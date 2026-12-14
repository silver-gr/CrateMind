"""Private copies, content keys and failure behaviour. No MLX or actual music required."""

import hashlib
import json
import sys
from types import SimpleNamespace

import pytest

from scripts.research.hybrid_analysis import allin1, pilot
from scripts.research.hybrid_analysis.inference import _blocks


def _track(tmp_path):
    source = tmp_path / "recording.wav"
    source.write_bytes(b"synthetic recording")
    return {
        "id": 1,
        "audio_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "duration_s": 9,
        "bpm": 120,
        "grid_revision": "a",
        "path": str(source),
        "beat_times_s": [i / 2 for i in range(19)],
        "structure": {
            "version": 6,
            "track_id": 1,
            "quality": 0.93,
            "sections": [{"beats": 18, "bass": True, "start_s": 0}],
            "anchors": [],
            "phrases": [],
            "fills": [],
        },
    }


def _output():
    return {
        "decoded_s": 9,
        "segments": [
            {"start": 0, "end": 5.2, "label": "verse"},
            {"start": 5.2, "end": 9, "label": "chorus"},
        ],
    }


def test_identity_and_unknown_roles_are_not_inferred_from_paths(tmp_path):
    row = _track(tmp_path)
    key = allin1.key(row, {"model": "a"})
    assert key == allin1.key({**row, "path": "renamed.wav"}, {"model": "a"})
    assert key != allin1.key(row, {"model": "b"})
    for field in ("audio_sha256", "duration_s", "grid_revision"):
        assert key != allin1.key({**row, field: "other"}, {"model": "a"})
    assert allin1.events(_output(), row)[1] == {
        "time_s": 5.2,
        "kind": "segment",
        "label": "chorus",
        "beat": 10.4,
    }
    manifest = tmp_path / "selection.json"
    manifest.write_text(json.dumps([row, {**row, "id": 2}]))
    with pytest.raises(ValueError, match="duplicate recording"):
        allin1.load_manifest(manifest)


@pytest.mark.parametrize(
    "change",
    [
        {"start": 5},
        {"start": 5.3},
        {"end": 5.2},
        {"end": 8},
        {"end": float("nan")},
        {"label": "/private/path"},
    ],
)
def test_overlaps_holes_partial_or_invalid_segments_never_score(tmp_path, change):
    result = _output()
    result["segments"][1].update(change)
    with pytest.raises(ValueError):
        allin1.events(result, _track(tmp_path))


@pytest.mark.parametrize("samples", [1, 200, 320, 321, 2183, 3007])
def test_overlapping_blocks_keep_every_spectrogram_frame_once(samples):
    positions = []
    for span, keep in _blocks(samples, 80, 10):
        assert 0 <= span.start < span.stop <= samples
        positions.extend(range(span.start // 10 + keep.start, span.start // 10 + keep.stop))
    assert positions == list(range((samples + 9) // 10))


def _guards(monkeypatch):
    monkeypatch.setattr(pilot, "_playing", lambda: False)
    monkeypatch.setattr(pilot, "_sample", lambda: (1, 40, 0))
    monkeypatch.setattr(pilot.shutil, "disk_usage", lambda _: SimpleNamespace(free=8 * 1024**3))


def test_anonymous_scratch_run_is_atomic_and_resumable(tmp_path, monkeypatch):
    _guards(monkeypatch)
    row = _track(tmp_path)
    command = [
        sys.executable,
        "-c",
        """
import json,sys,pathlib
p=pathlib.Path(json.loads(sys.stdin.readline()))
assert p.name=='input.wav' and p.read_bytes()==b'synthetic recording'
p.write_bytes(b'changed scratch')
p.with_name('result.json').write_text(sys.argv[1])
sys.stdin.readline()
""",
        json.dumps({"raw": _output(), "metrics": {"mlx_peak_bytes": 321}}),
    ]
    out = tmp_path / "job"
    out.mkdir()
    assert pilot.batch([row], out, command, {}, {}, 10) == 0
    run = allin1.latest(out, row, {})
    assert run["status"] == "ok" and run["metrics"]["mlx_peak_bytes"] == 321
    assert "recording.wav" not in json.dumps(run)
    assert (tmp_path / "recording.wav").read_bytes() == b"synthetic recording"
    assert not list(out.glob("tmp*"))
    assert pilot.batch([row], out, ["must-not-launch"], {}, {}, 10) == 0
    assert len(list(out.glob("ledger/*/*.json"))) == 1


def test_changed_audio_refuses_inference_and_keeps_failure_history(tmp_path, monkeypatch):
    _guards(monkeypatch)
    row = _track(tmp_path)
    (tmp_path / "recording.wav").write_bytes(b"another version")
    assert pilot.batch([row], tmp_path, ["must-not-launch"], {}, {}, 10) == 1
    assert allin1.latest(tmp_path, row, {})["reason"] == "identity"
    monkeypatch.setattr(pilot, "_playing", lambda: True)
    assert pilot.batch([row], tmp_path, ["must-not-launch"], {}, {}, 10) == 1
    run = allin1.latest(tmp_path, row, {})
    assert run["status"] == "not_run" and run["reason"] == "playback"
    assert len(list(tmp_path.glob("ledger/*/*.json"))) == 2


def test_pressure_abort_is_not_cached_as_a_success(tmp_path, monkeypatch):
    _guards(monkeypatch)
    row = _track(tmp_path)
    samples = iter([(1, 40, 0), (1, 40, 0), (4, 10, 5)])
    monkeypatch.setattr(pilot, "_sample", lambda: next(samples))
    assert (
        pilot.batch(
            [row], tmp_path, [sys.executable, "-c", "import time; time.sleep(20)"], {}, {}, 10
        )
        == 1
    )
    run = allin1.latest(tmp_path, row, {})
    assert run["status"] == "failed" and run["reason"] == "memory_pressure" and run["raw"] is None
    assert not list(tmp_path.glob("tmp*"))


def test_low_disk_defers_before_the_anonymous_copy(tmp_path, monkeypatch):
    _guards(monkeypatch)
    row = _track(tmp_path)
    monkeypatch.setattr(pilot.shutil, "disk_usage", lambda _: SimpleNamespace(free=0))
    assert pilot.batch([row], tmp_path, ["must-not-launch"], {}, {}, 10) == 1
    run = allin1.latest(tmp_path, row, {})
    assert (run["status"], run["reason"], run["raw"]) == ("not_run", "low_disk", None)


def test_demixer_uses_the_same_frame_phase_with_short_final_block():
    # 7.8 s windows, 25% overlap and 100 spectrogram frames per second.
    hop = 441
    stride = 585 * hop
    samples = 44100 * 97 + 17
    blocks = list(_blocks(samples, stride, hop))
    assert blocks[1][0].start == 2 * stride
    assert blocks[-1][0].stop == samples
    assert sum(keep.stop - keep.start for _, keep in blocks) == 9701
    with pytest.raises(ValueError, match="clocks"):
        list(_blocks(samples, stride + 1, hop))


def test_worker_yields_between_blocks_and_clears_the_pause_marker(tmp_path, monkeypatch):
    from scripts.research.hybrid_analysis import inference

    states = iter([b"2", b"2", b"1"])
    monkeypatch.setattr(inference.subprocess, "check_output", lambda *a, **k: next(states))
    pauses = []

    def paused(_seconds):
        assert (tmp_path / "paused").exists()
        pauses.append((tmp_path / "position").read_text())

    monkeypatch.setattr(inference.time, "sleep", paused)
    inference._cooldown(tmp_path / "input.wav", 400)
    assert pauses == ["400", "400"]
    assert not (tmp_path / "paused").exists()


def test_between_track_pause_protects_the_next_recording(monkeypatch):
    samples = iter([(2, 33, 0), (1, 41, 0)])
    monkeypatch.setattr(pilot, "_sample", lambda: next(samples))
    monkeypatch.setattr(pilot, "_playing", lambda: False)
    waits = []
    monkeypatch.setattr(pilot.time, "sleep", waits.append)
    pilot._ready(20)
    assert waits == [1]
    monkeypatch.setattr(pilot, "_playing", lambda: True)
    with pytest.raises(RuntimeError, match="playback"):
        pilot._ready(20)
