"""`.claude/skills/set-health-check/scripts/check_set.py`, the checker of a finished set recording. It runs apart from
the app (`uv run`, numpy only), so it carries copies of a few of the app's values: they are compared here. Then the
whole script runs on a made-up collection with a made-up recording."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import pytest

from app.services import mix_log, playback_loudness, recording_review, set_video

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / ".claude/skills/set-health-check/scripts/check_set.py"
LIB = ROOT / "frontend/src/lib"

spec = importlib.util.spec_from_file_location("check_set", SCRIPT)
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)

needs_ffmpeg = pytest.mark.skipif(not (shutil.which("ffmpeg") and shutil.which("ffprobe")),
                                  reason="UNKNOWN: no ffmpeg or ffprobe on PATH, so no recording was checked")


def test_its_copies_match_the_app():
    assert check.CHANNEL == mix_log._CHANNEL
    assert (check.CLIP_DBFS, check.PINNED_DBFS) == (recording_review.CLIP_DBFS, recording_review.PINNED_DBFS)
    assert check.MIN_CHAPTER_S == set_video.MIN_CHAPTER_S
    log = (LIB / "deckEventLog.ts").read_text(encoding="utf-8")
    assert dict(re.findall(r'(\w+): "([^"]+)"', re.search(r"KIND_LABEL.*?\{(.*?)\}", log)[1])) == \
        {kind: word for word, kind in check.KINDS.items()}
    assert check.OWNED in log
    mixer = (LIB / "mixer.ts").read_text(encoding="utf-8")
    assert float(re.search(r"FILTER_DEAD_ZONE = ([\d.]+)", mixer)[1]) == check.FILTER_DEAD_ZONE
    assert "trimDb = (v: number) => clamp(v, -1, 1) * 12" in mixer
    ids = json.loads((ROOT / "native/src-tauri/tauri.preview.conf.json").read_text(encoding="utf-8"))
    assert ids["identifier"] == check.APP_ID


def test_auto_gain_matches_the_app():
    for lufs, peak in ((-7.1, 0.7), (-10.4, -0.2), (-20, -0.5), (-20, 7), (-30, -20), (-8, 7), (0.5, 1), (-70, -70)):
        assert check.auto_gain(lufs, peak, -18, True) == pytest.approx(
            playback_loudness._result("ready", lufs, peak)["gain_db"])
    ts = (LIB / "playbackLoudness.ts").read_text(encoding="utf-8")
    assert {k: int(v) for k, v in re.findall(r"const (\w+) = (-?\d+);", ts)} == {
        "SERVER_TARGET_LUFS": -18, "AUTO_GAIN_TARGET_DEFAULT": -12, "AUTO_GAIN_TARGET_MAX": -9, "MIN_GAIN_DB": -24,
        "MAX_GAIN_DB": 12, "TRUE_PEAK_CEILING_DBFS": -1, "MIN_TRUSTED_PEAK_DBFS": -70, "MAX_TRUSTED_PEAK_DBFS": 6,
        "MAX_LOUDNESS_ABOVE_PEAK_DB": 12, "SILENCE_LUFS": -70}
    assert check.auto_gain(-7, 0.6, -12, True) == -5  # the target
    assert check.auto_gain(-14, 0, -12, True) == -1  # the peak holds it
    assert check.auto_gain(-7, 7, -12, True) == -11  # a peak no one trusts: the baseline
    assert check.auto_gain(-7, 0, -12, False) == 0
    assert check.auto_gain(None, None, -12, True) is None


@pytest.mark.parametrize("starts", [[2, 200, 400], [0, 5, 300, 304, 590], [-20, 100, 100.5, 350]])
def test_chapters_match_the_youtube_package(starts):
    ids = [1, 2, 1, 3, 4][:len(starts)]
    plays = [{"t0": s, "track_id": i, "name": f"T{i}"} for s, i in zip(starts, ids)]
    app = set_video.chapters([(s, s + 150, i, f"T{i}") for s, i in zip(starts, ids)], 600)
    assert check.chapters(plays, 600, lambda t: t) == set_video.chapter_text(app).split("\n")


def test_a_silence_across_chunks_is_one_run():
    runs = check.add_runs([], np.array([0, 1, 1], bool), 0, 4)
    runs = check.add_runs(runs, np.array([1, 1, 0, 1, 0], bool), 3, 4)
    assert runs == [[1, 5]]


# --- the whole script --------------------------------------------------------------------------------------------------

RATE = 44100
START = datetime(2026, 1, 2, 20, 0, tzinfo=UTC)


def collection(tmp_path: Path, ext: str) -> tuple[Path, Path]:
    """3 s of nothing, track 1 for 40 s on deck A, 15 s of nothing, track 2 for 40 s on deck B 3 dB down, 4 s of nothing."""
    rng = np.random.default_rng(7)
    tone = [0.2 * np.sin(2 * np.pi * f * np.arange(40 * RATE) / RATE) + 0.05 * rng.standard_normal(40 * RATE) for f in (220, 330)]
    down = 10 ** (-3 / 20)
    quiet = lambda s: np.zeros(s * RATE)  # noqa: E731
    sounds = {"one.wav": tone[0], "two.wav": tone[1],
              "rec.wav": np.concatenate([quiet(3), tone[0], quiet(15), tone[1] * down, quiet(4)])}
    generation = tmp_path / "data/datasets/g1"
    exports = generation / "exports"
    exports.mkdir(parents=True)
    for name, x in sounds.items():
        pcm = np.repeat((x * 32767).astype("<i2")[:, None], 2, axis=1).tobytes()
        subprocess.run(["ffmpeg", "-v", "error", "-f", "s16le", "-ar", str(RATE), "-ac", "2", "-i", "-", str(tmp_path / name)],
                       input=pcm, check=True)
    rec = exports / f"CrateMind-recording-2026-01-02_20-00.{ext}"
    subprocess.run(["ffmpeg", "-v", "error", "-i", str(tmp_path / "rec.wav"), str(rec)], check=True)
    rec.with_suffix(".json").write_text(json.dumps({"version": 1, "started_at": START.isoformat()}))
    past = (datetime.now(UTC) - timedelta(minutes=5)).timestamp()
    os.utime(rec, (past, past))

    root = tmp_path / "data"
    (root / "active.json").write_text(json.dumps({"version": 1, "generation": "g1", "catalog": "catalog.sqlite"}))
    db = sqlite3.connect(generation / "catalog.sqlite")
    db.execute("CREATE TABLE tracks (id INTEGER, absolute_path TEXT, artist TEXT, title TEXT, loudness_lufs REAL, "
               "loudness_peak_db REAL, bpm_grid REAL, quality TEXT, quality_cutoff_hz INTEGER, quality_before_change TEXT)")
    db.execute("CREATE TABLE play_events (track_id INTEGER, deck TEXT, played_at TEXT, ended_at TEXT, played_seconds REAL)")
    for i, (name, a, b, *quality) in enumerate((("one", 3, 43, "ok", 20000, None), ("two", 58, 98, None, None, "transcode")), 1):
        db.execute("INSERT INTO tracks VALUES (?,?,?,?,-12,-3,180,?,?,?)", (i, str(tmp_path / f"{name}.wav"), "Synthetic", name, *quality))
        at = [(START + timedelta(seconds=s)).strftime("%Y-%m-%d %H:%M:%S.%f") for s in (a, b)]
        db.execute("INSERT INTO play_events VALUES (?,?,?,?,?)", (i, "AB"[i - 1], *at, b - a))
    db.commit()
    db.close()
    (root / "logs").mkdir()
    lines = ["4 deck events during " + rec.name]
    for deck, kind, pos, at in (("A", "εκκίνηση", 0, 3), ("A", "παύση", 40, 43), ("B", "εκκίνηση", 0, 58), ("B", "τέλος κομματιού", 40, 98)):
        lines.append(f"20:00:00.000 Deck {deck} · {kind} · θέση 0:{pos:02d}.00 · εγγραφή {at // 60}:{at % 60:02d}.00 · καμία ενέργεια χρήστη ακόμη")
    (root / "logs/cratemind.log").write_text(
        "".join(f"2026-01-02T20:01:42Z backend CrateMind decks: {line}\n" for line in lines), encoding="utf-8")
    return root, rec


def run(root: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(SCRIPT), "--data", str(root), *args], capture_output=True, text=True, encoding="utf-8")


@needs_ffmpeg
@pytest.mark.parametrize("ext", ["m4a", "wav"])
def test_the_whole_check(tmp_path, ext):
    root, rec = collection(tmp_path, ext)
    before = {p: hashlib.sha256(p.read_bytes()).hexdigest() for p in tmp_path.rglob("*") if p.is_file()}

    # The check alone writes nothing.
    done = run(root, rec.name)
    assert done.returncode == 0, done.stderr
    assert "Before the first sound 3.0 s, after the last 4.0 s" in done.stdout
    assert re.search(r"- 0:4[23], 1[45]\.\d\d s: no deck was playing: dead air", done.stdout)
    assert re.search(r"\| 1 \| 0:03 \| A \| Synthetic - one \|.*\| [+-]0\.[01] \|", done.stdout)
    assert re.search(r"\| 2 \| 0:58 \| B \| Synthetic - two \|.*\| -3\.[01] \|", done.stdout)
    assert "UNKNOWN causes" in done.stdout  # no mix log
    # A file nobody measured is never passed over in silence (2026-12-22: 15 of 19 files were).
    assert re.search(r"Synthetic - two \|.*file quality UNKNOWN \(the file changed since; it was transcode\)", done.stdout)
    assert not re.search(r"Synthetic - one \|.*file quality", done.stdout)
    assert {p for p in tmp_path.rglob("*") if p.is_file()} == set(before)

    # Both ends go, the dead air stays.
    done = run(root, rec.name, "--trim")
    assert done.returncode == 0, done.stderr
    cut = rec.with_name(f"{rec.stem}-cut.{ext}")
    assert check.probe(cut)["seconds"] == pytest.approx(95, abs=0.6)  # whole packets, two silent ones kept
    assert "every kept sample identical" in done.stdout
    assert cut.with_name(f"{cut.stem}-tracklist.txt").read_text(encoding="utf-8") == "0:00 Synthetic - one\n0:55 Synthetic - two\n"

    # A second run replaces nothing.
    made = cut.read_bytes()
    again = run(root, rec.name, "--trim")
    assert again.returncode != 0 and "already there" in again.stderr and cut.read_bytes() == made

    cut.unlink()
    done = run(root, rec.name, "--trim", "--cut-dead-air")
    assert done.returncode == 0, done.stderr
    assert check.probe(cut)["seconds"] == pytest.approx(80, abs=1)
    assert "stays as it was" in done.stdout  # the first tracklist
    assert {p: hashlib.sha256(p.read_bytes()).hexdigest() for p in before} == before


@needs_ffmpeg
def test_a_cut_that_lost_sound_is_noticed(tmp_path):
    root, rec = collection(tmp_path, "wav")
    n = check.scan(rec, RATE)["n"]
    assert check.same_samples(rec, rec, [(0, n)]) == (0, 0.0)
    wrong, loudest = check.same_samples(rec, rec, [(0, 10 * RATE), (11 * RATE, n)])
    assert wrong > RATE and loudest > 0.1


@needs_ffmpeg
def test_no_recording_and_no_collection(tmp_path):
    root, rec = collection(tmp_path, "wav")
    short = run(root)  # 102 s is a test, not a set
    assert short.returncode != 0 and "Skipped, only 1:42 long" in short.stdout
    assert "No CrateMind collection" in run(tmp_path / "nowhere").stderr
