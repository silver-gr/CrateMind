#!/usr/bin/env python3
"""Live AAC recording on Windows: does the bundled ffmpeg read a binary pipe and encode it as the recorder asks?

The one Windows failure the recorder's own fallback cannot catch is a silent one: a stdin translated as text would make
garbage that never "dies". So the Windows job (.github/workflows/windows.yml) runs this on the staged `ffmpeg.exe`
and `ffprobe.exe` with the backend's own environment:

(a) 5 s of f32le stereo written through `subprocess.Popen(stdin=PIPE)` into `ffmpeg -f f32le … -i pipe:0 -c:a pcm_f32le
    -f f32le <out>` must come back byte for byte;
(b) the recorder's own command (`recorder._encoder_command` with `_aac_encoder` and `_hybrid`) fed the same 5 s must
    give an `.m4a` whose ffprobe duration is 4.9 to 5.2 s;
(c) it prints the encoder and whether the MP4 muxer has `hybrid_fragmented`.

Exit 0 on a pass, 1 on a mismatch, 2 (UNKNOWN, which fails the job) when a tool or the backend is missing.
"""

from __future__ import annotations

import argparse
import math
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[2] / "backend"
RATE = 48000
SECONDS = 5
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def samples() -> bytes:
    """A 440 Hz tone on the left and a 660 Hz one on the right, as interleaved little-endian float32."""
    out = bytearray()
    for n in range(RATE * SECONDS):
        out += struct.pack("<ff", 0.4 * math.sin(2 * math.pi * 440 * n / RATE), 0.3 * math.sin(2 * math.pi * 660 * n / RATE))
    return bytes(out)


def feed(command: list[str], data: bytes, timeout: float = 120) -> int:
    process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                               creationflags=NO_WINDOW)
    try:
        for at in range(0, len(data), RATE * 8):  # one second a write, as the recorder's feeder does
            process.stdin.write(data[at:at + RATE * 8])
            process.stdin.flush()
        process.stdin.close()
        _, err = process.communicate(timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as error:
        process.kill()
        print(f"ffmpeg did not take the pipe: {error!r}")
        return -1
    if process.returncode:
        print(err.decode("utf-8", "replace").strip())
    return process.returncode


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--ffmpeg", type=Path, required=True)
    parser.add_argument("--ffprobe", type=Path, required=True)
    args = parser.parse_args(argv)
    for tool in (args.ffmpeg, args.ffprobe):
        if not tool.is_file():
            print(f"UNKNOWN: {tool} does not exist")
            return 2
    sys.path.insert(0, str(BACKEND))
    try:
        from app.services import recorder
    except Exception as error:  # the backend's environment is missing: nothing was measured
        print(f"UNKNOWN: the backend could not be imported: {error!r}")
        return 2
    ffmpeg, ffprobe = str(args.ffmpeg), str(args.ffprobe)
    data = samples()
    failed = False
    with tempfile.TemporaryDirectory() as folder:
        raw = Path(folder) / "round-trip.f32"
        code = feed([ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "2",
                     "-i", "pipe:0", "-c:a", "pcm_f32le", "-f", "f32le", str(raw)], data)
        same = code == 0 and raw.is_file() and raw.read_bytes() == data
        print(f"(a) binary pipe round trip: {'same bytes' if same else 'MISMATCH'} (exit {code})")
        failed |= not same
        encoder, hybrid = recorder._aac_encoder(ffmpeg), recorder._hybrid(ffmpeg)
        print(f"(c) encoder {encoder}, hybrid_fragmented {'yes' if hybrid else 'no'}")
        m4a = Path(folder) / "CrateMind-recording-probe.m4a"
        code = feed(recorder._encoder_command(ffmpeg, m4a, RATE, encoder, hybrid), data)
        seconds = recorder._probe_seconds(ffprobe, m4a) if code == 0 else None
        good = seconds is not None and 4.9 <= seconds <= 5.2
        print(f"(b) live AAC command: {seconds if seconds is not None else 'no length'} s (exit {code})"
              f"{'' if good else ' MISMATCH'}")
        failed |= not good
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
