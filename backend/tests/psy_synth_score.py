"""Score the detector on synthetic psytrance. See psy_synth.py for Interlude attribution."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from app.services import beatgrid_detect as bd
from app.services import track_structure as ts
from tests.psy_arrangements import CASES, KNOWN_GAPS, STYLES, Case, template
from tests.psy_synth import GENERATOR_VERSION, Measured, OffBeat, Truth, measure, on_beats, render

REPO = Path(__file__).resolve().parents[2]
RUNS = REPO / ".omc/research/structure-synth-2026-12-15/runs"
TOLERANCES = {"phrase": 0, "bass_in": 1, "bass_out": 1, "anchor": 1, "buildup": 4, "fill": 1}
SEED_START = {"dev": 1_000_000, "holdout": 2_000_000}
UNKNOWN = "UNKNOWN"


@dataclass(frozen=True)
class Events:
    sections: tuple[tuple[int, int, bool, str], ...]
    anchors: tuple[int, ...]
    phrases: tuple[int, ...]
    fills: tuple[tuple[int, int], ...]


@dataclass(frozen=True)
class TrackScore:
    truth: Truth
    split: str
    measured: dict | None = None
    counts: dict | None = None
    reason: str = ""
    grid_failure: bool = False


def _match(found: list[int], expected: list[tuple[int, int]]) -> tuple[tuple[int, int], ...]:
    """Align ordered events, maximizing matches and then minimizing total beat error.

    Each expected event carries its own tolerance. Pairs are (found index, expected index).
    """
    empty = (0, 0, ())
    previous = [empty] * (len(expected) + 1)
    for i, beat in enumerate(found):
        row = [empty]
        for j, (target, tolerance) in enumerate(expected):
            best = max(previous[j + 1], row[-1], key=lambda score: score[:2])
            error = abs(beat - target)
            if error <= tolerance:
                count, neg_error, pairs = previous[j]
                matched = (count + 1, neg_error - error, pairs + ((i, j),))
                if matched[:2] > best[:2]:
                    best = matched
            row.append(best)
        previous = row
    return previous[-1][2]


def _event_beats(data: Events | Truth) -> dict[str, list[int]]:
    events = {kind: [] for kind in TOLERANCES}
    for previous, section in zip(data.sections, data.sections[1:]):
        beat, _, bass, _ = section
        if bass != previous[2]:
            events["bass_in" if bass else "bass_out"].append(beat)
    events["buildup"] = [beat for beat, _, _, kind in data.sections if kind == "buildup"]
    events["phrase"] = list(data.phrases)
    events["anchor"] = list(data.anchors)
    events["fill"] = [beat for beat, _ in data.fills]
    return events


def _score_events(truth: Truth, found: Events) -> dict:
    def eligible(beat: int) -> bool:
        return beat < truth.end_beat and not any(
            start <= beat < start + length for start, length in truth.ambiguous
        )

    expected_events = _event_beats(truth)
    found_events = _event_beats(found)
    returns = {beat + length for beat, length in truth.fills} - set(truth.anchors)
    counts = {}
    for kind, tolerance in TOLERANCES.items():
        expected = [(beat, tolerance) for beat in expected_events[kind] if eligible(beat)]
        actual = [beat for beat in found_events[kind] if eligible(beat)]
        if kind == "anchor":
            actual = [beat for beat in actual if all(abs(beat - end) > tolerance for end in returns)]
        counts[kind] = (len(expected), len(actual), len(_match(actual, expected)))

    expected_boundaries = [
        (beat, 4 if kind == "buildup" else 1)
        for beat, _, _, kind in truth.sections[1:] if eligible(beat)
    ]
    boundaries = [beat for beat, *_ in found.sections[1:] if eligible(beat)]
    paired = {i for i, _ in _match(boundaries, expected_boundaries)}
    bass_spans = [(beat, beat + length) for beat, length, bass, _ in truth.sections if bass]

    def in_bass(beat: int) -> bool:
        return any(start <= beat < end for start, end in bass_spans)

    unmatched = [beat for i, beat in enumerate(boundaries) if i not in paired]
    inside_bass = sum(in_bass(beat) for beat in unmatched)
    detected_phrases = {beat for beat in found.phrases if eligible(beat)}
    bass_phrases = [beat for beat in truth.phrases if eligible(beat) and in_bass(beat)]
    return {
        "kinds": counts,
        "false_split": (inside_bass, len(unmatched) - inside_bass, len(truth.fills)),
        "count_shift": (sum(beat not in detected_phrases for beat in bass_phrases), len(bass_phrases)),
    }


def _score_track(truth: Truth, result: Measured, split: str) -> TrackScore:
    grid, structure = result.grid, result.structure
    if grid is None or grid.beats is not None or grid.confidence < bd.MIN_CONFIDENCE:
        reason = "missing grid" if grid is None else (
            "non-steady grid" if grid.beats is not None else f"grid confidence {grid.confidence:.3f}"
        )
        return TrackScore(truth, split, reason=reason, grid_failure=True)

    try:
        anchor, = on_beats([grid.anchor_s], truth)
        if structure is None:
            return TrackScore(truth, split, reason="missing structure")
        starts = on_beats((section.start_s for section in structure.sections), truth)
        fills = on_beats((fill.start_s for fill in structure.fills), truth)
        events = Events(
            tuple((beat, s.beats, s.bass, s.kind) for beat, s in zip(starts, structure.sections, strict=True)),
            tuple(on_beats(structure.anchors, truth)),
            tuple(on_beats(structure.phrases, truth)),
            tuple((beat, fill.beats) for beat, fill in zip(fills, structure.fills, strict=True)),
        )
    except OffBeat as exc:
        return TrackScore(truth, split, reason=str(exc), grid_failure=True)

    entrance_drops = [
        beat for beat, section in zip(starts, structure.sections, strict=True)
        if section.entrance_drop and beat < truth.end_beat
    ]
    measured = {
        "grid": {"anchor": anchor, "bpm": grid.bpm, "confidence": grid.confidence},
        "quality": structure.quality, "sections": events.sections, "anchors": events.anchors,
        "phrases": events.phrases, "fills": events.fills, "entrance_drop": entrance_drops,
    }
    return TrackScore(truth, split, measured, _score_events(truth, events))


def _rate(numerator: int, denominator: int, scale: int = 1) -> float | str:
    return scale * numerator / denominator if denominator else UNKNOWN


def _aggregate(tracks: list[TrackScore]) -> dict:
    counts = [track.counts for track in tracks if track.counts is not None]
    kinds = {}
    for kind in TOLERANCES:
        expected = sum(data["kinds"][kind][0] for data in counts)
        found = sum(data["kinds"][kind][1] for data in counts)
        matches = sum(data["kinds"][kind][2] for data in counts)
        kinds[kind] = {
            "truth": expected, "detected": found, "matches": matches,
            "recall": _rate(matches, expected), "precision": _rate(matches, found),
        }
    inside_bass, inside_break, fills = (
        sum(data["false_split"][i] for data in counts) for i in range(3)
    )
    shifted, phrases = (sum(data["count_shift"][i] for data in counts) for i in range(2))
    return {
        "measured": len(counts), "total": len(tracks),
        "unmeasured": [track.truth.case for track in tracks if track.measured is None],
        "grid_failures": sum(track.grid_failure for track in tracks),
        "kinds": kinds,
        "false_split": {
            "count": inside_bass + inside_break, "inside_bass": inside_bass,
            "inside_break": inside_break, "truth_fills": fills,
            "per_100_fills": _rate(inside_bass + inside_break, fills, 100),
        },
        "count_shift": {"count": shifted, "bass_phrases": phrases, "share": _rate(shifted, phrases)},
        "entrance_drop": sum(len(track.measured["entrance_drop"]) for track in tracks if track.measured),
    }


def _summary(tracks: list[TrackScore]) -> dict:
    groups = defaultdict(list)
    slices = defaultdict(list)
    known = defaultdict(list)
    for track in tracks:
        group = f"{track.split}/{track.truth.style}"
        if track.truth.edge:
            known[f"{group}/{track.truth.edge}"].append(track)
        else:
            groups[group].append(track)
            for key, value in track.truth.choices.items():
                slices[f"{group}/{key}={value}"].append(track)
    return {
        "track_ids": [track.truth.case for track in tracks],
        "measured": sum(track.measured is not None for track in tracks),
        "total": len(tracks),
        "unmeasured": {track.truth.case: track.reason for track in tracks if track.measured is None},
        "groups": {name: _aggregate(group) for name, group in sorted(groups.items())},
        "slices": {name: _aggregate(group) for name, group in sorted(slices.items())},
        "known_gaps": {name: _aggregate(group) for name, group in sorted(known.items())},
    }


def _print_report(summary: dict) -> None:
    def display(value: float | str) -> str:
        return f"{value:.3f}" if isinstance(value, float) else value

    for key, label in (("groups", "By set and style"), ("slices", "By choice"),
                       ("known_gaps", "Known gaps and edges: expected to differ")):
        if not summary[key]:
            continue
        print(f"\n{label}")
        for name, stats in summary[key].items():
            print(f"{name} ({stats['measured']}/{stats['total']} measured, "
                  f"{stats['grid_failures']} grid failures)")
            for kind, event in stats["kinds"].items():
                print(f"  {kind:8} truth {event['truth']:4} detected {event['detected']:4} "
                      f"matches {event['matches']:4} recall {display(event['recall'])} "
                      f"precision {display(event['precision'])}")
            splits, shift = stats["false_split"], stats["count_shift"]
            print(f"  false_split {splits['count']} (bass {splits['inside_bass']}, "
                  f"break {splits['inside_break']}), {display(splits['per_100_fills'])} per 100 truth fills")
            print(f"  count_shift {shift['count']}/{shift['bass_phrases']} ({display(shift['share'])}); "
                  f"entrance_drop {stats['entrance_drop']}")
    if summary["unmeasured"]:
        print("\nUnmeasured: " + ", ".join(summary["unmeasured"]))
    print(f"measured {summary['measured']} of {summary['total']}")


def _run_target(name: str) -> Path:
    if not re.fullmatch(r"[a-zA-Z0-9_-][a-zA-Z0-9._-]*", name):
        raise ValueError("--save needs a plain run name")
    root = RUNS.resolve()
    if not root.is_relative_to(REPO.resolve()):
        raise ValueError("the runs directory resolves outside the repository")
    target = root / name
    if target.resolve().parent != root:
        raise ValueError("the run resolves outside the runs directory")
    if target.exists() or target.is_symlink():
        raise FileExistsError(f"run already exists: {target}")
    return target


def _detector_hashes() -> dict[str, str]:
    services = Path(bd.__file__).resolve().parent
    return {
        name: hashlib.sha256((services / name).read_bytes()).hexdigest()
        for name in ("track_structure.py", "beatgrid_detect.py", "structure_changes.py",
                     "drop_entrances.py", "drop_weights.py")
    }


def _save(name: str, summary: dict, tracks: list[TrackScore], provenance: dict) -> None:
    target = _run_target(name)
    target.parent.mkdir(parents=True, exist_ok=True)
    os.mkdir(target)
    rows = [
        {"id": track.truth.case, "truth": track.truth.to_json(), "measured": track.measured,
         "reason": track.reason, "grid_failure": track.grid_failure}
        for track in tracks
    ]
    for stem, data in (("summary", summary), ("tracks", rows), ("provenance", provenance)):
        with (target / f"{stem}.json").open("x", encoding="utf-8") as file:
            json.dump(data, file, indent=2, allow_nan=False)
            file.write("\n")


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        raise ValueError(message)


def _cases(styles: list[str], split: str, count: int, include_cases: bool):
    for style in styles:
        start = SEED_START[split] + 10_000 * list(STYLES).index(style)
        for seed in range(start, start + count):
            yield split, template(style, seed)
    if include_cases:
        yield from (("ci", case) for case in CASES)
        yield from (("known_gap", case) for case in KNOWN_GAPS)


def _run_case(case: Case, split: str) -> TrackScore:
    audio, truth = render(case)
    return _score_track(truth, measure(audio, hint_bpm=truth.bpm), split)


def main(argv: list[str] | None = None) -> int:
    parser = _Parser(description=__doc__)
    parser.add_argument("--styles", default=",".join(STYLES))
    parser.add_argument("--set", choices=SEED_START, default="dev")
    parser.add_argument("--count", type=int, default=40, help="template tracks per style")
    parser.add_argument("--cases", action="store_true", help="include CI cases and labelled known gaps")
    parser.add_argument("--save", metavar="NAME")
    try:
        args = parser.parse_args(argv)
        styles = [style.strip() for style in args.styles.split(",")]
        if any(style not in STYLES for style in styles) or len(styles) != len(set(styles)):
            raise ValueError("--styles needs a comma-separated list of distinct styles: " + ", ".join(STYLES))
        if not 1 <= args.count <= 10_000:
            raise ValueError("--count needs to be between 1 and 10000")
        if args.save is not None:
            _run_target(args.save)
            hashes = _detector_hashes()
            provenance = {
                "git_head": subprocess.check_output(
                    ["git", "rev-parse", "HEAD"], cwd=Path(__file__).resolve().parents[2], text=True,
                ).strip(),
                "sha256": hashes, "numpy_version": np.__version__, "generator_version": GENERATOR_VERSION,
                "track_structure_version": ts.VERSION, "beatgrid_detect_version": bd.VERSION,
                "arguments": vars(args),
            }

        tracks = []
        for split, case in _cases(styles, args.set, args.count, args.cases):
            track = _run_case(case, split)
            tracks.append(track)
            status = "measured" if track.measured is not None else f"{UNKNOWN} ({track.reason})"
            print(f"{split} {case.name}: {status}", flush=True)

        summary = _summary(tracks)
        if args.save is not None:
            if _detector_hashes() != hashes:
                raise ValueError("detector files changed during measurement")
            _save(args.save, summary, tracks, provenance)
        _print_report(summary)
        return 2 if summary["unmeasured"] else 0
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        print(f"psy_synth_score: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
