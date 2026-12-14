"""Run one local MLX process over a frozen recording manifest. Nothing is written to the app."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from . import allin1, native

WORKER = Path(__file__).with_name("inference.py")


def _atomic(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data)
    Path(f.name).replace(path)


def _sample():
    """macOS process-independent measurements. Swap growth includes other applications."""

    def read(*command):
        return subprocess.check_output(command, text=True, timeout=5)

    pressure = int(read("sysctl", "-n", "kern.memorystatus_vm_pressure_level"))
    available = int(re.search(r"(\d+)%", read("memory_pressure", "-Q"))[1])
    match = re.search(r"used\s*=\s*([.\d]+)([MG])", read("sysctl", "vm.swapusage"))
    swap = int(float(match[1]) * 1024 ** (2 if match[2] == "M" else 3))
    return pressure, available, swap


def _playing():
    # The CLI cannot see deck state. Defer while the desktop DJ app is open.
    result = subprocess.run(
        [
            "pgrep",
            "-if",
            r"(^|/)(cratemind-native|cratemind-backend|djay( Pro)?)(\s|$)",
        ],
        stdout=subprocess.DEVNULL,
        check=False,
        timeout=5,
    )
    return result.returncode != 1


def _ready(wait_s):
    # A previous track may briefly leave pressure elevated after its buffers
    # were released. Do no work until pressure clears, then recheck playback.
    until = time.monotonic() + wait_s
    while True:
        if _playing():
            raise RuntimeError("playback")
        level = _sample()[0]
        if level == 1:
            return
        if level != 2 or time.monotonic() >= until:
            raise RuntimeError("memory_pressure")
        time.sleep(1)


def _stop(process):
    if process is not None:
        process.stdin.close()
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def _infer(command, env, process, path, timeout, run):
    started = time.monotonic()
    _, free, swap = _sample()
    cold = process is None
    if cold:
        process = subprocess.Popen(
            command,
            env=env,
            cwd=path.parent.parent,
            text=True,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    metrics = run["metrics"]
    metrics.update(cold=cold, pressure_min_free_pct=free, swap_growth_bytes=0)
    try:
        process.stdin.write(json.dumps(str(path)) + "\n")
        process.stdin.flush()
        result = path.parent / "result.json"
        warning = 0
        while not result.exists():
            if process.poll() is not None:
                raise RuntimeError("worker_error")
            if time.monotonic() - started > timeout:
                raise RuntimeError("timeout")
            time.sleep(0.5)
            level, free, used = _sample()
            metrics["pressure_min_free_pct"] = min(free, metrics["pressure_min_free_pct"])
            metrics["swap_growth_bytes"] = max(used - swap, metrics["swap_growth_bytes"])
            paused = (path.parent / "paused").exists()
            warning = warning + 1 if level > 1 and not paused else 0
            # The worker waits between blocks on warning pressure. Abort on
            # critical pressure, a worker that fails to pause, or rapid swapping.
            if level > 1:
                metrics["warning_samples"] = metrics.get("warning_samples", 0) + 1
            if level >= 4 or warning >= 50 or metrics["swap_growth_bytes"] > 768 * 1024**2:
                raise RuntimeError("memory_pressure")
            if shutil.disk_usage("/").free < 1024**3:
                raise RuntimeError("low_disk")
            if _playing():
                raise RuntimeError("playback")
        payload = json.loads(result.read_bytes())
        if "error" in payload:
            run["exception"] = payload["error"]
            raise RuntimeError("worker_error")
        metrics.update(payload["metrics"], result_bytes=result.stat().st_size)
        run["raw"] = payload["raw"]
        return process
    except BaseException:
        _stop(process)
        raise
    finally:
        metrics["wall_s"] = time.monotonic() - started


def _copy_verified(row, scratch):
    if not isinstance(row.get("path"), str) or not row["path"]:
        raise ValueError("identity")
    source = Path(row["path"])
    if (
        not source.is_absolute()
        or not source.is_file()
        or source.suffix.lower()
        not in {".mp3", ".wav", ".aif", ".aiff", ".flac", ".m4a", ".ogg", ".aac"}
    ):
        raise ValueError("identity")
    if (
        min(shutil.disk_usage(scratch).free, shutil.disk_usage("/").free)
        < source.stat().st_size + 2 * 1024**3
    ):
        raise RuntimeError("low_disk")
    copy = scratch / ("input" + source.suffix.lower())
    shutil.copyfile(source, copy)
    with copy.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != row["audio_sha256"]:
            raise ValueError("identity")
    return copy


def batch(rows, out, command, env, config, timeout):
    process = None
    failed = False
    try:
        for i, row in enumerate(rows, 1):
            previous = allin1.latest(out, row, config)
            if previous and previous["status"] == "ok":
                print(f"{i}/{len(rows)} cached", flush=True)
                continue
            digest = allin1.key(row, config)
            run = {
                "key": digest,
                "audio_sha256": row["audio_sha256"],
                "status": "failed",
                "reason": None,
                "raw": None,
                "metrics": {},
                "started_ns": time.time_ns(),
            }
            try:
                _ready(min(timeout, 60) if process else 0)
                try:
                    if not any(event["kind"] == "section" for event in native.events(row)):
                        raise ValueError("baseline")
                except (KeyError, TypeError, ValueError):
                    raise ValueError("baseline") from None
                with tempfile.TemporaryDirectory(dir=out) as folder:
                    path = _copy_verified(row, Path(folder))
                    process = _infer(command, env, process, path, timeout, run)
                allin1.events(run["raw"], row)
                run["status"] = "ok"
            except ValueError as exc:
                if str(exc) in ("identity", "baseline"):
                    run.update(status="ineligible", reason=str(exc))
                else:
                    run["reason"] = "invalid_result"
            except RuntimeError as exc:
                run["reason"] = str(exc)
                if (
                    run["reason"] in ("playback", "memory_pressure", "low_disk")
                    and not run["metrics"]
                ):
                    run["status"] = "not_run"
            except (OSError, subprocess.SubprocessError):
                run["reason"] = "worker_error"
            except KeyboardInterrupt:
                run["reason"] = "interrupted"
                raise
            finally:
                data = json.dumps(run, allow_nan=False).encode()
                name = f"{run['started_ns']}-{hashlib.sha256(data).hexdigest()}.json"
                _atomic(out / "ledger" / digest / name, data)
            print(
                f"{i}/{len(rows)}",
                run["status"],
                run["reason"] or "",
                run["metrics"],
                flush=True,
            )
            if run["status"] != "ok":
                failed = True
                _stop(process)
                process = None
                if run["reason"] in (
                    "memory_pressure",
                    "playback",
                    "low_disk",
                    "worker_error",
                ):
                    break
    finally:
        _stop(process)
    return int(failed)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("manifest", "out", "python", "model-home"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument(
        "--model", default="harmonix-fold0", choices=("harmonix-fold0", "harmonix-all")
    )
    parser.add_argument("--limit", type=int, default=12)
    parser.add_argument("--timeout", type=int, default=300)
    args = parser.parse_args()
    if sys.platform != "darwin" or args.limit < 1 or args.timeout < 1:
        parser.error("requires macOS and positive limits")
    import fcntl

    os.umask(0o077)
    try:
        rows = allin1.load_manifest(args.manifest)
    except (ValueError, OSError):
        parser.error("unreadable or invalid private manifest")
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    env = {
        "PATH": os.environ["PATH"],
        "HOME": str(args.model_home.resolve()),
        "HF_HUB_DISABLE_TELEMETRY": "1",
        "OMP_NUM_THREADS": "1",
        "OPENBLAS_NUM_THREADS": "1",
        "VECLIB_MAXIMUM_THREADS": "1",
        "HF_HUB_OFFLINE": "1",
    }
    command = [
        str(args.python.absolute()),
        "-I",
        "-B",
        str(WORKER.resolve()),
        "--model",
        args.model,
    ]
    with (args.model_home / ".pilot.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            config = json.loads(
                subprocess.check_output(
                    [*command, "--identity"], env=env, timeout=60, stderr=subprocess.DEVNULL
                )
            )
        except (OSError, ValueError, subprocess.SubprocessError):
            parser.error("model environment unavailable, run inference.py --prepare first")
        saved = out / "config.json"
        if saved.exists() and json.loads(saved.read_text()) != config:
            parser.error("different model configuration, choose a separate output directory")
        _atomic(saved, json.dumps(config, sort_keys=True).encode())
        return batch(rows[: args.limit], out, command, env, config, args.timeout)


if __name__ == "__main__":
    sys.exit(main())
