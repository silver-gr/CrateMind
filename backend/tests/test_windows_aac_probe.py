"""The Windows CI probe for live AAC recording (scripts/desktop/windows_aac_probe.py): UNKNOWN without its tools, a
pass with this machine's ffmpeg (the run on the Windows runner is the proof that counts)."""
from __future__ import annotations

import importlib.util
import shutil
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "desktop" / "windows_aac_probe.py"


def _probe():
    spec = importlib.util.spec_from_file_location("windows_aac_probe", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_a_missing_tool_is_unknown(tmp_path, capsys):
    assert _probe().main(["--ffmpeg", str(tmp_path / "ffmpeg.exe"), "--ffprobe", str(tmp_path / "ffprobe.exe")]) == 2
    assert "UNKNOWN" in capsys.readouterr().out


@pytest.mark.skipif(not (shutil.which("ffmpeg") and shutil.which("ffprobe")),
                    reason="UNKNOWN: needs ffmpeg and ffprobe on PATH")
def test_this_machines_ffmpeg_passes(capsys):
    assert _probe().main(["--ffmpeg", shutil.which("ffmpeg"), "--ffprobe", shutil.which("ffprobe")]) == 0, capsys.readouterr().out
    out = capsys.readouterr().out
    assert "same bytes" in out and "MISMATCH" not in out


def test_an_ffmpeg_that_stops_reading_fails_within_the_timeout():
    """The timeout covers the writes: a child that never reads its stdin cannot hold the CI job."""
    import sys
    import time

    probe = _probe()
    began = time.monotonic()
    assert probe.feed([sys.executable, "-c", "import time; time.sleep(30)"], b"\0" * (probe.RATE * 8 * 5), timeout=1) == -1
    assert time.monotonic() - began < 10
