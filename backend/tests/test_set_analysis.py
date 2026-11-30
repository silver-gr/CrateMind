"""The set analysis's risk list and transition warnings (GET /sets/{id}/analysis)."""
from __future__ import annotations

from itertools import count

from app.api.sets import analysis

from app.models import DJSet, SetTrack, Track, TrackDJProfile

_PATHS = count()


def _set(db, tracks: list[tuple[dict, dict | None]], positions: list[int] | None = None) -> tuple[int, list[int]]:
    """A set of `tracks` (track fields, profile fields or None) at `positions` (0, 1, 2… by default)."""
    dj_set = DJSet(title="Set")
    db.add(dj_set)
    rows = []
    for fields, _ in tracks:
        row = Track(absolute_path=f"/t{next(_PATHS)}.wav", **fields)
        db.add(row)
        rows.append(row)
    db.commit()
    for index, (row, (_, profile)) in enumerate(zip(rows, tracks)):
        if profile is not None:
            db.add(TrackDJProfile(track_id=row.id, **profile))
        db.add(SetTrack(set_id=dj_set.id, track_id=row.id, position=positions[index] if positions else index))
    db.commit()
    return dj_set.id, [row.id for row in rows]


def test_the_risk_list_names_why_each_track_is_on_it(db):
    set_id, ids = _set(db, [
        ({"title": "retired"}, {"personal_status": "retired"}),
        ({"title": "avoid"}, {"personal_status": "avoid", "crowd_risk": "risky"}),  # the status is the reason
        ({"title": "switch on"}, {"personal_status": "approved", "crowd_risk": "risky"}),
        ({"title": "old seven"}, {"personal_status": "approved", "weirdness": 7}),
        ({"title": "switch off"}, {"personal_status": "approved", "weirdness": 9, "crowd_risk": "ok"}),
        ({"title": "six"}, {"personal_status": "approved", "weirdness": 6}),
        ({"title": "ordinary"}, {"personal_status": "weapon"}),
        ({"title": "no profile"}, None),
    ])
    risky = analysis(set_id, db)["risky_tracks"]
    assert [(row["position"], row["track_id"], row["reason"]) for row in risky] == [
        (0, ids[0], "retired"), (1, ids[1], "avoid"), (2, ids[2], "floor"), (3, ids[3], "floor"),
    ]
    assert all(row["label"].endswith(title) for row, title in zip(risky, ["retired", "avoid", "switch on", "old seven"]))


def test_a_bpm_jump_carries_both_tempos_and_the_rows_own_positions(db):
    # Positions 0, 2, 5: a middle row was removed earlier, so the previous position is not `position - 1`.
    set_id, _ = _set(db, [({"bpm": 145}, None), ({"bpm": 156}, None), ({"bpm": 150}, None)], positions=[0, 2, 5])
    warnings = analysis(set_id, db)["transition_warnings"]
    assert warnings == [{
        "kind": "bpm_jump", "from_position": 0, "to_position": 2, "from_bpm": 145, "to_bpm": 156,
        "message": "BPM jump 145->156",
    }]


def test_the_same_artist_in_a_row_is_named(db):
    set_id, _ = _set(db, [({"artist": "One", "title": "a"}, None), ({"artist": "One", "title": "b"}, None),
                          ({"artist": "Two", "title": "c"}, None)], positions=[3, 4, 9])
    warnings = analysis(set_id, db)["transition_warnings"]
    assert [(w["kind"], w["from_position"], w["to_position"], w["artist"]) for w in warnings] == [("same_artist", 3, 4, "One")]


def test_two_vocal_neighbours_are_noted_and_a_vocal_beside_samples_is_not(db):
    voices = ["vocal", "vocal", "samples", "vocal", None, "vocal", "vocal"]
    set_id, _ = _set(db, [({"title": str(i)}, None if voice is None else {"vocal_density": voice}) for i, voice in enumerate(voices)])
    warnings = analysis(set_id, db)["transition_warnings"]
    assert [(w["kind"], w["from_position"], w["to_position"]) for w in warnings] == [("two_vocals", 0, 1), ("two_vocals", 5, 6)]


def test_an_ordinary_set_has_no_risk_and_no_warning(db):
    set_id, _ = _set(db, [({"artist": "One", "bpm": 145}, {"personal_status": "approved"}),
                          ({"artist": "Two", "bpm": 146}, {"personal_status": "weapon", "vocal_density": "vocal"})])
    result = analysis(set_id, db)
    assert result["risky_tracks"] == [] and result["transition_warnings"] == []


def _styles(db, styles: list[str | None]) -> list[int]:
    set_id, _ = _set(db, [({"title": str(i)}, None if style is None else {"psy_substyle": style}) for i, style in enumerate(styles)])
    return analysis(set_id, db)["style_breaks"]


def test_the_energy_line_breaks_where_the_style_moves_more_than_one_rung(db):
    from app.services.recommender import STYLE_RUNG

    assert (STYLE_RUNG["Prog-psy"], STYLE_RUNG["Full-On"], STYLE_RUNG["Night Full-On"]) == (1, 3, 4)
    assert _styles(db, ["Prog-psy", "Full-On"]) == [1]


def test_one_rung_is_no_break(db):
    assert _styles(db, ["Full-On", "Night Full-On", "Full-On", "Goa Trance"]) == []


def test_a_row_without_a_style_neither_breaks_nor_resets_the_comparison(db):
    assert _styles(db, ["Prog-psy", None, "Full-On"]) == [2]
    assert _styles(db, [None, "Prog-psy", None, "Zenonesque", "Hi-Tech"]) == [4]


def test_no_styles_no_breaks(db):
    assert _styles(db, [None, None, None]) == []
