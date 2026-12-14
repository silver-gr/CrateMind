"""Project a frozen CrateMind v6 structure into comparison events."""

from bisect import bisect_left
from collections.abc import Sequence
from itertools import pairwise
from math import isfinite
from typing import TypedDict


class Event(TypedDict):
    time_s: float
    beat: float | None
    kind: str
    label: str


# Section times are rounded to milliseconds. The detector can place the opening
# beat a few milliseconds before playback zero. Keep that timestamp in the DTO.
_HEAD_TOLERANCE_S = 0.005
_BEAT_TIMESTAMP_TOLERANCE_S = 0.001
_DROP_GAP_BEATS = 32
_ROLES = ("drop", "groove", "breakdown", "buildup")
_CHANGE_LABELS = ("high_up", "high_down", "mid_up", "mid_down", "pattern")


def _finite(value: object) -> bool:
    return type(value) in (float, int) and isfinite(value)


def beat_at(beat_times_s: Sequence[float], time_s: float) -> float | None:
    """Return a zero-based beat position on a finite, strictly increasing grid.

    Linear interpolation uses the actual neighboring beats. A position up to
    one local beat outside either end uses the closest interval's duration.
    """
    if len(beat_times_s) < 2 or not _finite(time_s):
        return None
    right = min(max(bisect_left(beat_times_s, time_s), 1), len(beat_times_s) - 1)
    left = right - 1
    beat = left + (time_s - beat_times_s[left]) / (beat_times_s[right] - beat_times_s[left])
    return beat if -1 - 1e-9 <= beat <= len(beat_times_s) + 1e-9 else None


def _array(value: object, field: str) -> list:
    if not isinstance(value, list):
        raise TypeError(f"native {field} must be an array")
    return value


def _time(value: object, duration_s: float, field: str) -> float:
    if not _finite(value) or not -_HEAD_TOLERANCE_S <= value <= duration_s:
        raise ValueError(f"native {field} time must be within track duration")
    return max(0.0, float(value))


def _size(value: object, field: str) -> int:
    if type(value) is not int or value < 1:
        raise ValueError(f"native {field} must have a positive integer beat count")
    return value


def _section_labels(sections: list[dict]) -> list[str]:
    """Canonical keys for trackStructure.ts sectionParts at the default 8 bars.

    The shared entrance_candidates.json fixture tests the legacy drop rule on
    both sides. A role on a measured main or an inner change cannot mark a drop.
    """
    bass_indices = [i for i, section in enumerate(sections) if section["bass"]]
    first, last = (bass_indices[0], bass_indices[-1]) if bass_indices else (len(sections), -1)
    labels = []
    seen_main = built = False
    gap = 0
    for i, section in enumerate(sections):
        role = section.get("role")
        if section.get("kind") == "buildup":
            labels.append("buildup")
            gap, built = 0, True
        elif section["bass"]:
            drop = section.get("entrance_drop") is True or built or (seen_main and gap >= _DROP_GAP_BEATS)
            if role in ("buildup", "breakdown"):
                labels.append(role)
            elif drop:
                labels.append("drop")
            else:
                labels.append("groove" if seen_main or role in ("drop", "groove") else "main")
            seen_main, gap, built = True, 0, False
        else:
            base = "intro" if i < first else "outro" if i > last else "break"
            labels.append(role if role in ("buildup", "breakdown") else base)
            gap += section["beats"]
            built = built or role == "buildup" or any(
                change.get("role") == "buildup" for change in section.get("changes", [])
            )
    return labels


def events(record: dict) -> list[Event]:
    """Read the archived DTO without mutating it or flattening its raw roles.

    Phrases stay in the raw DTO. Each operational anchor, section and display
    change remains a separate event even when they share a time. A fill's end
    is derived only when its beat count can be placed on the measured grid.
    """
    duration_s = record.get("duration_s")
    if not _finite(duration_s) or duration_s <= 0:
        raise ValueError("native duration_s must be positive and finite")
    structure = record.get("structure")
    if not isinstance(structure, dict) or type(structure.get("version")) is not int or structure["version"] != 6:
        raise ValueError("native structure version must be 6")
    track_id = record.get("id")
    structure_id = structure.get("track_id")
    if type(track_id) is not int or track_id <= 0 or type(structure_id) is not int or structure_id != track_id:
        raise ValueError("native structure track_id must match record id")
    quality = structure.get("quality")
    if not _finite(quality) or not 0 <= quality <= 1:
        raise ValueError("native structure quality must be within [0, 1]")

    grid = _array(record.get("beat_times_s"), "beat_times_s")
    if any(not _finite(t) for t in grid) or any(b <= a for a, b in pairwise(grid)):
        raise ValueError("native beat_times_s must be finite and strictly increasing")
    sections = _array(structure.get("sections"), "sections")
    pending: list[tuple[float, str, str]] = []

    def add(time_s: float, kind: str, label: str) -> None:
        pending.append((_time(time_s, duration_s, kind), kind, label))

    starts = []
    for section in sections:
        if not isinstance(section, dict) or type(section.get("bass")) is not bool:
            raise ValueError("native section must provide a boolean bass state")
        _size(section.get("beats"), "section")
        starts.append(_time(section.get("start_s"), duration_s, "section"))
    if any(b <= a for a, b in pairwise(starts)):
        raise ValueError("native sections must have strictly increasing playback starts")

    for i, section in enumerate(sections):
        changes = _array(section.get("changes", []), "changes")
        end = starts[i + 1] if i + 1 < len(starts) else duration_s
        previous_time = starts[i]
        previous_offset = 0
        for change in changes:
            if not isinstance(change, dict) or change.get("kind") not in _CHANGE_LABELS:
                raise ValueError("native change must provide a recognized kind")
            time_s = _time(change.get("start_s"), duration_s, "change")
            offset = _size(change.get("offset_beats"), "change offset")
            if not previous_time < time_s < end or not previous_offset < offset < section["beats"]:
                raise ValueError("native changes must increase within their parent section")
            previous_time, previous_offset = time_s, offset
            role = change.get("role")
            label = "groove" if role == "drop" else role if role in _ROLES else change["kind"]
            add(time_s, "change", label)

    for time_s, label in zip(starts, _section_labels(sections), strict=True):
        add(time_s, "section", label)
    for time_s in _array(structure.get("anchors"), "anchors"):
        add(time_s, "anchor", "bass_anchor")
    for time_s in _array(structure.get("phrases"), "phrases"):
        _time(time_s, duration_s, "phrase")
    for fill in _array(structure.get("fills"), "fills"):
        if not isinstance(fill, dict):
            raise TypeError("native fill must provide a start and beat count")
        start = fill.get("start_s")
        size = _size(fill.get("beats"), "fill")
        add(start, "fill_start", "bass_fill")
        beat = beat_at(grid, start)
        if beat is None:
            continue
        index = round(beat)
        if not 0 <= index < len(grid) or abs(grid[index] - start) > _BEAT_TIMESTAMP_TOLERANCE_S:
            raise ValueError("native fill start does not lie on a measured beat")
        end = index + size
        if end < len(grid):
            add(grid[end], "fill_end", "bass_fill")

    return [
        Event(time_s=time_s, beat=beat_at(grid, time_s), kind=kind, label=label)
        for time_s, kind, label in sorted(pending)
    ]
