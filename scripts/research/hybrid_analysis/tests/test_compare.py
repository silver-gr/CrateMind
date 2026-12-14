import json

import pytest

from scripts.research.hybrid_analysis.compare import aggregate, compare, review_queue


def boundary(time_s, beat=None, kind="section", label="groove"):
    return {"time_s": time_s, "beat": beat, "kind": kind, "label": label}


def segment(time_s, beat=None):
    return boundary(time_s, beat, "segment", "chorus")


def test_matching_maximizes_count_before_closeness():
    # Pairing 10.0 to its nearest neighbor at 10.1 would strand both outer events.
    comparison = compare([boundary(10), boundary(10.6)], [segment(9.58), segment(10.1)], 20)
    measurement = comparison["section_only"]["half_second"]
    assert measurement["matched_count"] == 2
    assert [
        (pair["native"]["time_s"], pair["challenger"]["time_s"]) for pair in measurement["matches"]
    ] == [
        (10, 9.58),
        (10.6, 10.1),
    ]
    assert [pair["delta_s"] for pair in measurement["matches"]] == pytest.approx([-0.42, -0.5])


def test_matching_minimizes_total_error_and_is_deterministic_at_ties():
    native = [boundary(10.0), boundary(10.25), boundary(10.5)]
    measurement = compare(native, [segment(10.14), segment(10.49)], 20)["section_only"][
        "half_second"
    ]
    assert [pair["native"]["time_s"] for pair in measurement["matches"]] == [10.25, 10.5]
    assert [event["time_s"] for event in measurement["unmatched_native"]] == [10.0]
    tied_input = [boundary(10.5), boundary(10)]
    tied = compare(tied_input, [segment(10.25)], 20)["section_only"]["half_second"]
    assert tied["matches"][0]["native"]["time_s"] == 10
    assert tied == compare(tied_input[::-1], [segment(10.25)], 20)["section_only"]["half_second"]


def test_edges_and_coincident_evidence_do_not_inflate_agreement():
    native = [
        boundary(0, 0),
        boundary(10, 20, "section", "groove"),
        boundary(10, 20, "anchor", "bass entry"),
        boundary(10, None, "anchor", "bass entry"),
        boundary(20, 40, "change", "mids"),
        boundary(30, 60, "anchor", "bass entry"),
        boundary(40, 80, "fill_start", "fill"),
        boundary(40.25, 80.5, "fill_end", "fill"),
        boundary(60, 120),
    ]
    challenger = [
        segment(0, 0),
        segment(10.25, 20.5),
        segment(10.25, 20.5),
        segment(20.25, 40.5),
        segment(30.25, 60.5),
        segment(40.125, 80.25),
        segment(60, 120),
    ]
    comparison = compare(native, challenger, 60)
    sections = comparison["section_only"]["one_bar"]
    display = comparison["section_and_change"]["one_bar"]
    assert sections["matched_count"] == sections["recall_denominator"] == 1
    assert display["matched_count"] == display["recall_denominator"] == 2
    assert sections["precision_denominator"] == display["precision_denominator"] == 4
    first = sections["matches"][0]
    assert first["native"]["observations"] == [
        {"kind": "anchor", "label": "bass entry"},
        {"kind": "section", "label": "groove"},
    ]
    assert first["challenger"]["labels"] == ["chorus"]
    assert first["delta_s"] == 0.25
    assert first["delta_beats"] == 0.5
    assert [event["time_s"] for event in display["unmatched_challenger"]] == [30.25, 40.125]
    assert [event["time_s"] for event in comparison["context"]["native_events"]] == [
        10,
        20,
        30,
        40,
        40.25,
    ]
    json.dumps(comparison, allow_nan=False)


def test_seconds_and_fractional_beats_have_independent_tolerances():
    comparison = compare(
        [boundary(10, 32), boundary(20, 64), boundary(30, 96)],
        [segment(10.4, 33.25), segment(21.3, 68), segment(31.3, 100.0001)],
        40,
    )
    sections = comparison["section_only"]
    assert {name: row["matched_count"] for name, row in sections.items()} == {
        "half_second": 1,
        "three_seconds": 3,
        "one_beat": 0,
        "one_bar": 2,
    }


def test_empty_sources_and_unknown_positions_have_different_denominators():
    unknown = compare([boundary(5), boundary(9, 18)], [segment(5.3)], 15)
    unknown_beat = unknown["section_only"]["one_bar"]
    assert unknown_beat["status"] == "unmeasurable"
    assert unknown_beat["recall_denominator"] == unknown_beat["precision_denominator"] == 0
    assert unknown_beat["f1"] is unknown_beat["precision"] is unknown_beat["recall"] is None
    assert not unknown_beat["unmatched_native"]
    assert (
        len(unknown_beat["unmeasurable_native"])
        == len(unknown_beat["unmeasurable_challenger"])
        == 1
    )
    assert unknown["section_only"]["half_second"]["matched_count"] == 1

    partial = compare([boundary(5), boundary(9, 18)], [segment(9.3, 18.6)], 15)
    partial_beat = partial["section_only"]["one_bar"]
    assert partial_beat["status"] == "partial"
    assert partial_beat["recall_denominator"] == 1
    assert partial_beat["unmeasurable_native"][0]["time_s"] == 5

    actually_empty = compare([boundary(9, 18)], [], 15)["section_only"]["one_bar"]
    assert actually_empty["status"] == "measured"
    assert actually_empty["recall"] == actually_empty["f1"] == 0
    assert actually_empty["precision"] is None
    assert len(actually_empty["unmatched_native"]) == 1

    no_boundaries = compare([], [], 15)["section_only"]["one_bar"]
    assert no_boundaries["status"] == "no_boundaries"
    assert no_boundaries["f1"] is None


def test_aggregate_pools_counts_and_reports_unmeasurable_coverage():
    first = compare([boundary(5, 10)], [segment(5, 10)], 20)
    second = compare([boundary(5, 10), boundary(10, 20), boundary(15, 30)], [segment(5, 10)], 20)
    third = compare([boundary(5)], [segment(5)], 20)
    summary = aggregate(iter([first, second, third]))["section_only"]["one_bar"]
    assert summary["matched_count"] == 2
    assert summary["precision_denominator"] == 2
    assert summary["recall_denominator"] == 4
    assert summary["f1_denominator"] == 6
    assert summary["precision"] == 1
    assert summary["recall"] == 0.5
    assert summary["f1"] == pytest.approx(2 / 3)
    assert summary["tracks_by_status"] == {"measured": 2, "unmeasurable": 1}
    assert summary["unmeasurable_native_count"] == summary["unmeasurable_challenger_count"] == 1
    assert aggregate([])["section_and_change"]["half_second"]["recall"] is None


def test_review_queue_prioritizes_anchors_and_samples_agreement_with_variable_grid():
    # 40 beats at 240 BPM, then 120 BPM. Review clips use both intervals.
    beats = [i * 0.25 for i in range(40)] + [10 + i * 0.5 for i in range(101)]
    comparison = compare(
        [
            boundary(10, 40, "change", "mids"),
            boundary(20, 60, "section", "groove"),
            boundary(20, 60, "anchor", "bass entry"),
            boundary(35.25, 90.5, "fill_end", "fill"),
        ],
        [segment(11, 42), segment(35, 90)],
        60,
        beat_times_s=beats,
    )
    assert comparison["section_only"]["one_bar"]["matched_count"] == 0
    assert comparison["section_and_change"]["half_second"]["matched_count"] == 0
    unknown = compare([boundary(15)], [segment(35)], 60)
    items = review_queue({"track-b": comparison, "unknown": unknown})
    assert [(row["track_id"], row["category"]) for row in items] == [
        ("track-b", "unmatched_native"),
        ("track-b", "unmatched_challenger"),
        ("track-b", "sampled_agreement"),
    ]
    assert items[0]["challenger"] is None
    assert items[1]["native"] is None
    assert items[1]["nearby_context"][0]["kinds"] == ["fill_end"]
    assert items[2]["delta_s"] == 1
    assert (items[2]["clip_start_s"], items[2]["clip_end_s"]) == (2, 26)
    assert (items[1]["clip_start_s"], items[1]["clip_end_s"]) == (19, 51)
    json.dumps(items, allow_nan=False)


def test_review_sampling_is_seeded_and_clips_can_be_unavailable():
    comparison = compare([boundary(5, 10)], [segment(5.3, 10.6)], 15)
    inputs = {"track-c": comparison, "track-b": comparison, "track-a": comparison}
    kwargs = {"disagreement_limit": 0, "agreement_limit": 2, "seed": 1}
    items = review_queue(inputs, **kwargs)
    assert items == review_queue(dict(reversed(list(inputs.items()))), **kwargs)
    assert len({item["track_id"] for item in items}) == 2
    assert all(item["clip_start_s"] is item["clip_end_s"] is None for item in items)


def test_disagreement_sample_balances_both_sides_and_recordings():
    def track():
        return compare(
            [boundary(4, 8), boundary(12, 24), boundary(20, 40)],
            [segment(8, 16), segment(16, 32)],
            30,
        )

    picked = review_queue({"a": track(), "b": track()}, disagreement_limit=4)
    assert {(p["track_id"], p["category"]) for p in picked} == {
        (i, k) for i in ("a", "b") for k in ("unmatched_native", "unmatched_challenger")
    }
