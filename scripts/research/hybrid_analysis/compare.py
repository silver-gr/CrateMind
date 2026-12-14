"""Measure boundary agreement on the native structure clock."""

from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from itertools import pairwise, zip_longest
from math import isfinite
from random import Random
from typing import TypedDict


class Boundary(TypedDict):
    time_s: float
    beat: float | None
    kind: str
    label: str


class Observation(TypedDict):
    kind: str
    label: str


class Event(TypedDict):
    time_s: float
    beat: float | None
    kinds: list[str]
    labels: list[str]
    observations: list[Observation]
    review_clip: list[float] | None


class Agreement(TypedDict):
    matched_count: int
    precision_denominator: int
    recall_denominator: int
    f1_denominator: int
    precision: float | None
    recall: float | None
    f1: float | None


class Match(TypedDict):
    native: Event
    challenger: Event
    delta_s: float
    delta_beats: float | None


class Measurement(Agreement):
    unit: str
    tolerance: float
    status: str
    matches: list[Match]
    unmatched_native: list[Event]
    unmatched_challenger: list[Event]
    unmeasurable_native: list[Event]
    unmeasurable_challenger: list[Event]


class Summary(Agreement):
    unit: str
    tolerance: float
    tracks_by_status: dict[str, int]
    unmeasurable_native_count: int
    unmeasurable_challenger_count: int


class Context(TypedDict):
    native_events: list[Event]


class Comparison(TypedDict):
    section_only: dict[str, Measurement]
    section_and_change: dict[str, Measurement]
    context: Context


class Aggregate(TypedDict):
    section_only: dict[str, Summary]
    section_and_change: dict[str, Summary]


class ReviewItem(TypedDict):
    track_id: str
    category: str
    event: Event
    native: Event | None
    challenger: Event | None
    delta_s: float | None
    delta_beats: float | None
    clip_start_s: float | None
    clip_end_s: float | None
    nearby_context: list[Event]


TOLERANCES = {
    "half_second": ("second", 0.5),
    "three_seconds": ("second", 3.0),
    "one_beat": ("beat", 1.0),
    "one_bar": ("beat", 4.0),
}
CONTEXT_KINDS = {"anchor", "fill_start", "fill_end"}
REVIEW_RADIUS_BEATS = 32
BOUNDARY_EPSILON = 1e-9

_SKIP_NATIVE = 0
_SKIP_CHALLENGER = 1
_MATCH = 2


def _review_clip(
    beat: float | None, beat_times_s: Sequence[float], duration_s: float
) -> list[float] | None:
    if beat is None or len(beat_times_s) < 2:
        return None

    def time_at(position: float) -> float:
        # Use the nearest interval at the edges, then clip to the track.
        left = max(0, min(int(position), len(beat_times_s) - 2))
        start, end = beat_times_s[left], beat_times_s[left + 1]
        seconds = start + (position - left) * (end - start)
        return min(duration_s, max(0.0, seconds))

    return [time_at(beat - REVIEW_RADIUS_BEATS), time_at(beat + REVIEW_RADIUS_BEATS)]


def _events(
    boundaries: Iterable[Boundary], duration_s: float, beat_times_s: Sequence[float]
) -> list[Event]:
    by_time: dict[float, list[Boundary]] = {}
    for boundary in boundaries:
        time_s = boundary["time_s"]
        if not isfinite(time_s):
            raise ValueError("boundary time must be finite")
        if 0 < time_s < duration_s:
            by_time.setdefault(time_s, []).append(boundary)

    events = []
    for time_s, group in sorted(by_time.items()):
        beats = {beat for row in group if (beat := row["beat"]) is not None and isfinite(beat)}
        beat = next(iter(beats)) if len(beats) == 1 else None
        observations = sorted({(row["kind"], row["label"]) for row in group})
        events.append(
            Event(
                time_s=time_s,
                beat=beat,
                kinds=sorted({kind for kind, _ in observations}),
                labels=sorted({label for _, label in observations}),
                observations=[{"kind": kind, "label": label} for kind, label in observations],
                review_clip=_review_clip(beat, beat_times_s, duration_s),
            )
        )
    return events


def _pair_indices(
    native: Sequence[float], challenger: Sequence[float], tolerance: float
) -> list[tuple[int, int]]:
    """Match in time order, maximizing count and then minimizing total absolute error."""
    width = len(challenger)
    below = [(0, 0.0)] * (width + 1)
    actions = [bytearray(width) for _ in native]

    # Every state can skip one event or pair both heads. Keep the scores for
    # only two rows and record the winning moves for traceback.
    for i in range(len(native) - 1, -1, -1):
        row = [(0, 0.0)] * (width + 1)
        for j in range(width - 1, -1, -1):
            score, action = below[j], _SKIP_NATIVE
            if row[j + 1] > score:
                score, action = row[j + 1], _SKIP_CHALLENGER

            distance = abs(challenger[j] - native[i])
            if distance <= tolerance + BOUNDARY_EPSILON:
                count, negative_error = below[j + 1]
                paired = count + 1, negative_error - distance
                if paired >= score:
                    score, action = paired, _MATCH

            row[j], actions[i][j] = score, action
        below = row

    pairs = []
    i = j = 0
    while i < len(native) and j < width:
        action = actions[i][j]
        if action == _MATCH:
            pairs.append((i, j))
            i, j = i + 1, j + 1
        elif action == _SKIP_CHALLENGER:
            j += 1
        else:
            i += 1
    return pairs


def _rates(matched: int, native_count: int, challenger_count: int) -> Agreement:
    f1_denominator = native_count + challenger_count
    return {
        "matched_count": matched,
        "precision_denominator": challenger_count,
        "recall_denominator": native_count,
        "f1_denominator": f1_denominator,
        "precision": matched / challenger_count if challenger_count else None,
        "recall": matched / native_count if native_count else None,
        "f1": 2 * matched / f1_denominator if f1_denominator else None,
    }


def _beat_delta(native: Event, challenger: Event) -> float | None:
    start, end = native["beat"], challenger["beat"]
    return end - start if start is not None and end is not None else None


def _measure(
    native: list[Event], challenger: list[Event], unit: str, tolerance: float
) -> Measurement:
    unmeasurable_native = []
    unmeasurable_challenger = []
    status = "measured" if native or challenger else "no_boundaries"
    if unit == "second":
        native_positions = [event["time_s"] for event in native]
        challenger_positions = [event["time_s"] for event in challenger]
    else:
        unmeasurable_native = [event for event in native if event["beat"] is None]
        unmeasurable_challenger = [event for event in challenger if event["beat"] is None]
        native = [event for event in native if event["beat"] is not None]
        challenger = [event for event in challenger if event["beat"] is not None]
        if (unmeasurable_native and not native) or (unmeasurable_challenger and not challenger):
            # A source had boundaries but supplied no usable positions. Its
            # counterpart cannot be scored against an apparent empty set.
            status = "unmeasurable"
            native, challenger = [], []
        elif unmeasurable_native or unmeasurable_challenger:
            status = "partial"

        native_positions = [beat for event in native if (beat := event["beat"]) is not None]
        challenger_positions = [beat for event in challenger if (beat := event["beat"]) is not None]

    pairs = _pair_indices(native_positions, challenger_positions, tolerance)
    matched_native = {i for i, _ in pairs}
    matched_challenger = {j for _, j in pairs}
    matches = [
        Match(
            native=native[i],
            challenger=challenger[j],
            delta_s=challenger[j]["time_s"] - native[i]["time_s"],
            delta_beats=_beat_delta(native[i], challenger[j]),
        )
        for i, j in pairs
    ]
    return {
        **_rates(len(pairs), len(native), len(challenger)),
        "unit": unit,
        "tolerance": tolerance,
        "status": status,
        "matches": matches,
        "unmatched_native": [event for i, event in enumerate(native) if i not in matched_native],
        "unmatched_challenger": [
            event for j, event in enumerate(challenger) if j not in matched_challenger
        ],
        "unmeasurable_native": unmeasurable_native,
        "unmeasurable_challenger": unmeasurable_challenger,
    }


def compare(
    native: Iterable[Boundary],
    challenger: Iterable[Boundary],
    duration_s: float,
    *,
    beat_times_s: Sequence[float] | None = None,
) -> Comparison:
    """Compare native sections and display changes to challenger segments.

    Beat coordinates are fractional zero-based indices on the native grid,
    which callers supply on both sources. Optional beat times are used only
    for the playback window around each event.
    """
    if not isfinite(duration_s) or duration_s <= 0:
        raise ValueError("track duration must be positive and finite")
    beat_times = () if beat_times_s is None else beat_times_s
    if any(not isfinite(time) for time in beat_times) or any(
        current <= previous for previous, current in pairwise(beat_times)
    ):
        raise ValueError("beat times must be finite and strictly increasing")

    native_events = _events(native, duration_s, beat_times)
    challenger_events = _events(challenger, duration_s, beat_times)
    sections = [event for event in native_events if "section" in event["kinds"]]
    sections_and_changes = [
        event for event in native_events if {"section", "change"}.intersection(event["kinds"])
    ]
    return {
        "section_only": {
            name: _measure(sections, challenger_events, unit, tolerance)
            for name, (unit, tolerance) in TOLERANCES.items()
        },
        "section_and_change": {
            name: _measure(sections_and_changes, challenger_events, unit, tolerance)
            for name, (unit, tolerance) in TOLERANCES.items()
        },
        "context": {"native_events": native_events},
    }


def _summarize(measurements: Iterable[dict[str, Measurement]]) -> dict[str, Summary]:
    measurements = list(measurements)
    summary = {}
    for name, (unit, tolerance) in TOLERANCES.items():
        rows = [measurement[name] for measurement in measurements]
        summary[name] = Summary(
            **_rates(
                sum(row["matched_count"] for row in rows),
                sum(row["recall_denominator"] for row in rows),
                sum(row["precision_denominator"] for row in rows),
            ),
            unit=unit,
            tolerance=tolerance,
            tracks_by_status=dict(Counter(row["status"] for row in rows)),
            unmeasurable_native_count=sum(len(row["unmeasurable_native"]) for row in rows),
            unmeasurable_challenger_count=sum(len(row["unmeasurable_challenger"]) for row in rows),
        )
    return summary


def aggregate(comparisons: Iterable[Comparison]) -> Aggregate:
    """Pool boundary counts across eligible tracks for directional agreement."""
    comparisons = list(comparisons)
    return {
        "section_only": _summarize(row["section_only"] for row in comparisons),
        "section_and_change": _summarize(row["section_and_change"] for row in comparisons),
    }


def _review_item(
    track_id: str,
    category: str,
    native: Event | None,
    challenger: Event | None,
    context: Sequence[Event],
) -> ReviewItem:
    event = native if native is not None else challenger
    assert event is not None
    clip = event["review_clip"]
    nearby_context = []
    for other in context:
        delta = _beat_delta(event, other)
        if delta is not None and abs(delta) <= TOLERANCES["one_bar"][1] + BOUNDARY_EPSILON:
            nearby_context.append(other)
    return {
        "track_id": track_id,
        "category": category,
        "event": event,
        "native": native,
        "challenger": challenger,
        "delta_s": challenger["time_s"] - native["time_s"] if native and challenger else None,
        "delta_beats": _beat_delta(native, challenger) if native and challenger else None,
        "clip_start_s": clip[0] if clip is not None else None,
        "clip_end_s": clip[1] if clip is not None else None,
        "nearby_context": nearby_context,
    }


def _review_order(item: ReviewItem) -> tuple[int, str, float, str]:
    kinds = item["event"]["kinds"]
    if "section" in kinds:
        priority = 0 if "anchor" in kinds else 1
    elif item["category"] == "unmatched_challenger":
        priority = 4 if item["nearby_context"] else 2
    else:
        priority = 3
    return priority, item["track_id"], item["event"]["time_s"], item["category"]


def review_queue(
    comparisons_by_track: Mapping[str, Comparison],
    *,
    disagreement_limit: int = 12,
    agreement_limit: int = 4,
    seed: int = 0,
) -> list[ReviewItem]:
    """Prioritize unmatched display boundaries and sample one-bar agreements.

    Tracks with incomplete beat measurements are excluded from this queue.
    Clips are centered on the native event or the lone challenger event.
    """
    if disagreement_limit < 0 or agreement_limit < 0:
        raise ValueError("review limits must be nonnegative")
    disagreements = []
    agreements = []
    for track_id, comparison in sorted(comparisons_by_track.items()):
        measurement = comparison["section_and_change"]["one_bar"]
        if measurement["status"] != "measured":
            continue
        context = [
            event
            for event in comparison["context"]["native_events"]
            if CONTEXT_KINDS.intersection(event["kinds"])
        ]
        for event in measurement["unmatched_native"]:
            disagreements.append(_review_item(track_id, "unmatched_native", event, None, context))
        for event in measurement["unmatched_challenger"]:
            disagreements.append(
                _review_item(track_id, "unmatched_challenger", None, event, context)
            )
        for match in measurement["matches"]:
            agreements.append(
                _review_item(
                    track_id, "sampled_agreement", match["native"], match["challenger"], context
                )
            )

    # Alternate the two directions of disagreement. Give each recording one
    # turn before selecting a second excerpt from the same track and side.
    seen = Counter()
    ranked = []
    for item in sorted(disagreements, key=_review_order):
        group = (item["track_id"], item["category"])
        ranked.append((seen[group], item))
        seen[group] += 1
    ranked.sort(key=lambda pair: pair[0])
    native = [item for _, item in ranked if item["category"] == "unmatched_native"]
    other = [item for _, item in ranked if item["category"] == "unmatched_challenger"]
    pairs = zip_longest(native, other)
    selected = [item for pair in pairs for item in pair if item is not None][:disagreement_limit]
    return selected + Random(seed).sample(agreements, min(agreement_limit, len(agreements)))
