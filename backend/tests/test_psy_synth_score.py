import hashlib
import json
import subprocess
import sys
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest

from app.services.beatgrid_detect import GridResult
from app.services.track_structure import Section, Structure
from tests import psy_synth_score as score
from tests.psy_arrangements import CASES, KNOWN_GAPS, template
from tests.psy_synth import GENERATOR_VERSION, Measured, truth_of


def test_ordered_matching_maximizes_hits_before_minimizing_error():
    # The nearest match for 4 is 4, but taking it would leave 5 unmatched.
    assert score._match([4, 5], [(3, 1), (4, 1)]) == ((0, 0), (1, 1))
    assert score._match([10, 11], [(11, 1)]) == ((1, 0),)
    assert score._match([10], [(9, 0), (11, 1)]) == ((0, 1),)
    assert len(score._match([11, 11], [(11, 0)])) == 1


def test_events_mask_ambiguous_spans_tail_and_only_non_truth_fill_returns():
    truth = replace(
        truth_of(CASES[0]), end_beat=128, ambiguous=((28, 8), (108, 4)),
        sections=((0, 16, False, ""), (16, 48, True, "buildup"), (64, 32, True, ""),
                  (96, 32, False, "")),
        anchors=(16, 32, 64), phrases=(0, 16, 32, 64, 96, 110),
        fills=((28, 4), (60, 4), (76, 4)),
    )
    found = score.Events(
        sections=((0, 20, False, ""), (20, 12, True, "buildup"), (32, 32, True, "buildup"),
                  (64, 8, True, ""), (72, 24, True, ""), (96, 8, False, ""),
                  (104, 6, False, ""), (110, 18, False, ""), (128, 1, True, "buildup")),
        anchors=(16, 35, 63, 81, 128),
        phrases=(0, 16, 34, 65, 96, 111, 128),
        fills=((29, 4), (61, 4), (77, 4), (128, 4)),
    )
    result = score._score_events(truth, found)
    assert result["kinds"] == {
        "phrase": (4, 4, 3), "bass_in": (1, 1, 0), "bass_out": (1, 1, 1),
        "anchor": (2, 2, 2), "buildup": (1, 1, 1), "fill": (2, 2, 2),
    }
    assert result["false_split"] == (1, 1, 3)
    assert result["count_shift"] == (1, 2)


@pytest.mark.parametrize(
    ("failure", "reason", "grid_failure"),
    [
        ("no_grid", "missing grid", True),
        ("unsteady", "non-steady grid", True),
        ("unconfident", "grid confidence", True),
        ("no_structure", "missing structure", False),
        ("off_grid", "15 ms limit", True),
        ("off_section", "15 ms limit", True),
    ],
)
def test_unmeasured_tracks_have_unknown_rates(failure, reason, grid_failure):
    truth = truth_of(CASES[0])
    start = float(truth.beats_s[truth.first_downbeat])
    grid = GridResult(truth.bpm, start, 1, 0, 1)
    section = Section(start, 64, False, 0)
    structure = Structure(1, (section,), (), (start,))
    match failure:
        case "no_grid":
            grid = None
        case "unsteady":
            grid = replace(grid, beats=np.array([start]))
        case "unconfident":
            grid = replace(grid, confidence=0.799)
        case "no_structure":
            structure = None
        case "off_grid":
            grid = replace(grid, anchor_s=start + 0.016)
        case "off_section":
            structure = replace(structure, sections=(replace(section, start_s=start + 0.016),))

    track = score._score_track(truth, Measured(grid, structure), "ci")
    assert track.measured is None and track.counts is None
    assert reason in track.reason
    assert track.grid_failure is grid_failure
    report = score._aggregate([track])
    assert report["measured"] == 0
    assert report["unmeasured"] == [truth.case]
    assert report["grid_failures"] == int(grid_failure)
    assert all(kind["recall"] == kind["precision"] == "UNKNOWN" for kind in report["kinds"].values())
    assert report["false_split"]["per_100_fills"] == "UNKNOWN"
    assert report["count_shift"]["share"] == "UNKNOWN"


def test_case_roster_and_split_seeds():
    styles = ["darkforest", "fullon"]
    cases = list(score._cases(styles, "dev", 1, True))
    assert [(split, case.seed) for split, case in cases[:2]] == [
        ("dev", 1_020_000), ("dev", 1_000_000),
    ]
    assert cases[2:] == [("ci", case) for case in CASES] + [
        ("known_gap", case) for case in KNOWN_GAPS
    ]
    # The holdout recipe is distinct. This enumerates cases without rendering them.
    assert [case.seed for _, case in score._cases(styles, "holdout", 1, False)] == [
        2_020_000, 2_000_000,
    ]


@pytest.fixture
def temporary_runs(tmp_path, monkeypatch):
    repo = tmp_path / "repo"
    repo.mkdir()
    runs = repo / ".omc" / "research" / "runs"
    monkeypatch.setattr(score, "REPO", repo)
    monkeypatch.setattr(score, "RUNS", runs)
    return runs


def test_save_guard_refuses_names_and_symlinks(tmp_path, temporary_runs, monkeypatch):
    runs = temporary_runs
    sentinel = tmp_path / "sentinel"
    sentinel.mkdir()
    for name in ("../escape", "..", "nested/name", str(sentinel)):
        with pytest.raises(ValueError, match="plain run name"):
            score._save(name, {}, [], {})
    assert not runs.exists()

    # An escaped ancestor must also be rejected before creating any directories.
    (score.REPO / ".omc").symlink_to(sentinel, target_is_directory=True)
    with pytest.raises(ValueError, match="outside the repository"):
        score._save("new", {}, [], {})
    assert list(sentinel.iterdir()) == []
    (score.REPO / ".omc").unlink()

    runs.mkdir(parents=True)
    (runs / "existing").mkdir()
    (runs / "inside").symlink_to(runs / "missing")
    (runs / "outside").symlink_to(sentinel)
    for name in ("existing", "inside"):
        with pytest.raises(FileExistsError):
            score._save(name, {}, [], {})
    with pytest.raises(ValueError, match="outside the runs directory"):
        score._save("outside", {}, [], {})

    monkeypatch.setattr(score, "RUNS", runs.parent / "redirect")
    score.RUNS.symlink_to(sentinel, target_is_directory=True)
    with pytest.raises(ValueError, match="outside the repository"):
        score._save("new", {}, [], {})
    assert list(sentinel.iterdir()) == []
    assert list((runs / "existing").iterdir()) == []


def test_end_to_end_save(temporary_runs, capsys):
    args = ["--styles", "fullon", "--count", "1", "--save", "test-run"]
    assert score.main(args) == 0
    run = temporary_runs / "test-run"
    assert {path.name for path in run.iterdir()} == {"summary.json", "tracks.json", "provenance.json"}
    summary = json.loads((run / "summary.json").read_text())
    case = template("fullon", 1_000_000)
    assert summary["track_ids"] == [case.name]
    assert summary["measured"] == summary["total"] == 1
    assert summary["unmeasured"] == {}
    assert set(summary["slices"]) == {f"dev/fullon/{key}={value}" for key, value in case.choices.items()}
    for group in [*summary["groups"].values(), *summary["slices"].values()]:
        for kind in group["kinds"].values():
            assert isinstance(kind["recall"], (int, float)) or kind["recall"] == "UNKNOWN"
            assert isinstance(kind["precision"], (int, float)) or kind["precision"] == "UNKNOWN"
        for rate in (group["false_split"]["per_100_fills"], group["count_shift"]["share"]):
            assert isinstance(rate, (int, float)) or rate == "UNKNOWN"
    tracks = json.loads((run / "tracks.json").read_text())
    track, = tracks
    assert track["id"] == track["truth"]["case"] == case.name
    assert all(isinstance(beat, int) for beat in track["measured"]["phrases"])
    provenance = json.loads((run / "provenance.json").read_text())
    assert len(provenance["git_head"]) >= 40
    assert provenance["generator_version"] == GENERATOR_VERSION
    assert provenance["numpy_version"] == np.__version__
    assert provenance["arguments"]["save"] == "test-run"
    assert set(provenance["sha256"]) == {
        "beatgrid_detect.py", "track_structure.py", "structure_changes.py",
        "drop_entrances.py", "drop_weights.py",
    }
    services = Path(score.bd.__file__).resolve().parent
    for name, digest in provenance["sha256"].items():
        assert digest == hashlib.sha256((services / name).read_bytes()).hexdigest()
    assert capsys.readouterr().out.endswith("measured 1 of 1\n")


def test_unknown_exits_two_and_cli_errors_exit_one(monkeypatch, capsys):
    def unmeasured(case, split):
        return score.TrackScore(truth_of(case), split, reason="missing grid", grid_failure=True)

    monkeypatch.setattr(score, "_run_case", unmeasured)
    assert score.main(["--styles", "fullon", "--count", "1"]) == 2
    output = capsys.readouterr().out
    assert "fullon_1000000: UNKNOWN (missing grid)" in output
    assert "Unmeasured: fullon_1000000" in output
    assert output.endswith("measured 0 of 1\n")
    assert score.main(["--count", "0"]) == 1
    assert score.main(["--invalid-option"]) == 1


def test_render_and_measure_in_a_fresh_process_do_not_import_live_settings():
    script = """
import sys
from tests.psy_synth_score import measure, render, template

audio, truth = render(template("fullon", 1_000_000))
assert measure(audio, hint_bpm=truth.bpm).structure is not None
assert "app.services.drop_entrances" in sys.modules
assert {"app.config", "app.db", "app.services.audio_analysis"}.isdisjoint(sys.modules)
"""
    backend = Path(__file__).resolve().parents[1]
    result = subprocess.run(
        [sys.executable, "-c", script], cwd=backend, capture_output=True, text=True, timeout=30,
    )
    assert result.returncode == 0, result.stderr
