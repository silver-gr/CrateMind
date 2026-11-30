"""What the taste-profile readers (stage 3) must never move: full ranked outputs, pinned.

Three hand-built libraries, each scored through ``build_context`` + ``recommend``:

A. an unrated library (tempos, keys, styles, statuses and pair notes, but no energy, darkness, melody,
   role, ``transition_role`` or ``tempo_bridge_score``): next-after-A and bridge A->B, in both library
   profiles and under every energy direction. A missing rating is never a penalty.
B. the same tracks with ratings (melody, darkness, energy, the roles «γέφυρα» and «ανάσα»), asked as a
   therapy library, under every direction. No reader of a DJ rating acts in therapy.
C. an energy-rated library (styles the same, one rung and three rungs apart), asked as a DJ library with
   the direction on «Ελεύθερα» ("free"), the control's start value.

The fixture ``fixtures/recommender_stage3_golden.json`` was written once, from the scorer of the commit
that added this file (the reader-less preparation commit), and checked there against the scorer before
it. There is no write mode: a reader that needs a new fixture is wrong.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.models import Track, TrackDJProfile, TrackPairNote
from app.services import recommender

GOLDEN = Path(__file__).parent / "fixtures" / "recommender_stage3_golden.json"
DIRECTIONS = ("free", "hold", "up", "down")
OWN_KEY_METHOD = "cqt-octave-trained-v2"

# (bpm, tag key, own key and its confidence, profile). The first row is Track A, the second Track B.
UNRATED = [
    (145.0, "8A", None, dict(psy_substyle="Full-On", personal_status="approved")),
    (150.0, "9A", None, dict(psy_substyle="Night Full-On", personal_status="approved")),
    (145.0, "8A", None, dict(psy_substyle="Full-On", personal_status="weapon")),
    (146.0, "9A", None, dict(psy_substyle="Night Full-On", personal_status="approved")),
    (148.0, "8B", None, dict(psy_substyle="Darkpsy", personal_status="testing")),      # two rungs from A
    (152.0, "2B", None, dict(psy_substyle="Hi-Tech")),                                  # three rungs, status unknown
    (290.0, "9A", None, None),                                                          # double tempo, no profile
    (147.0, None, ("8A", 0.9), None),                                                   # own key, confident
    (147.0, None, ("8A", 0.4), dict(personal_status="approved")),                       # own key, uncertain
    (149.0, None, ("3B", 0.4), None),                                                   # uncertain and a clash
    (160.0, None, None, dict(psy_substyle="Full-On", personal_status="approved")),      # no key
    (None, "8A", None, None),                                                           # no tempo
    (146.0, "8A", None, dict(psy_substyle="Morning Full-On", personal_status="testing")),
    (146.0, "8A", None, dict(psy_substyle="Full-On", personal_status="approved")),
    (148.0, "9A", None, dict(psy_substyle="Twilight", personal_status="weapon")),
    (145.0, "8A", None, dict(psy_substyle="Full-On", personal_status="retired")),       # never suggested
]
# (from, to, rating, type) by row number, 1-based as the ids are: A -> 13 worked, A -> 14 clashed, 15 -> B worked.
NOTES = [(1, 13, 4, None), (1, 14, 1, None), (15, 2, 5, "blend")]

# Library B: the ratings laid over UNRATED, by row number.
RATINGS = {
    1: dict(melody=2, darkness=2, energy=6),
    2: dict(melody=2, darkness=8, energy=8),
    3: dict(melody=2, darkness=6, energy=6, set_role="bridge"),
    4: dict(melody=8, darkness=2, energy=8, set_role="reset"),
    5: dict(melody=5, darkness=10, energy=2, set_role="bridge,reset"),
    6: dict(energy=10, darkness=4),
    9: dict(melody=3, energy=4),
    11: dict(energy=6, set_role="reset"),
    13: dict(melody=1, darkness=8),
    14: dict(melody=9, darkness=6, energy=8),
}

# Library C: energy only.
ENERGY_ONLY = [
    (145.0, "8A", None, dict(psy_substyle="Full-On", energy=6)),
    (148.0, "8A", None, dict(psy_substyle="Full-On", energy=8)),
    (145.0, "8A", None, dict(psy_substyle="Full-On", energy=6)),
    (145.0, "8A", None, dict(psy_substyle="Full-On", energy=8)),
    (145.0, "8A", None, dict(psy_substyle="Full-On", energy=2)),
    (146.0, "8A", None, dict(psy_substyle="Night Full-On", energy=6)),                  # one rung
    (146.0, "8A", None, dict(psy_substyle="Night Full-On", energy=10)),
    (147.0, "8A", None, dict(psy_substyle="Hi-Tech", energy=6)),                        # three rungs
    (147.0, "8A", None, dict(psy_substyle="Hi-Tech", energy=4)),
    (146.0, "8A", None, dict(energy=8)),                                                # no style
    (146.0, "8A", None, dict(psy_substyle="Full-On")),                                  # no energy
    (146.0, "8A", None, dict(psy_substyle="Prog-psy", energy=6)),                       # two rungs
]


def _build(db, rows, ratings=None, notes=()) -> tuple[Track, Track]:
    tracks = []
    for n, (bpm, key, own, profile) in enumerate(rows, start=1):
        extra = dict(key_analyzed=own[0], key_analyzed_confidence=own[1], key_analyzed_method=OWN_KEY_METHOD) if own else {}
        track = Track(absolute_path=f"/golden/{n:02}.wav", bpm=bpm, key_text=key, missing=False, **extra)
        db.add(track)
        db.commit()
        db.refresh(track)
        assert track.id == n  # the fixture names tracks by id
        fields = {**(profile or {}), **((ratings or {}).get(n, {}))}
        if fields:
            db.add(TrackDJProfile(track_id=n, **fields))
        tracks.append(track)
    for a, b, rating, kind in notes:
        db.add(TrackPairNote(from_track_id=a, to_track_id=b, rating=rating, transition_type=kind))
    db.commit()
    return tracks[0], tracks[1]


def _ranked(db, a: Track, b: Track | None, dj: bool, direction: str) -> list[list]:
    ctx = recommender.build_context(db, a, b, recent_days=None, dj=dj, energy_direction=direction)
    return [[row["track_id"], row["score"], row["match"], row["reasons"]]
            for row in recommender.recommend(db, ctx, limit=1000)]


def _outputs(db, a: Track, b: Track, profiles: tuple[str, ...], directions: tuple[str, ...]) -> dict[str, list]:
    return {f"{mode}|{profile}|{direction}": _ranked(db, a, b if mode == "bridge" else None, profile == "dj", direction)
            for mode in ("next", "bridge") for profile in profiles for direction in directions}


def outputs_a(db) -> dict[str, list]:
    return _outputs(db, *_build(db, UNRATED, notes=NOTES), ("dj", "therapy"), DIRECTIONS)


def outputs_b(db) -> dict[str, list]:
    return _outputs(db, *_build(db, UNRATED, RATINGS, NOTES), ("therapy",), DIRECTIONS)


def outputs_c(db) -> dict[str, list]:
    return _outputs(db, *_build(db, ENERGY_ONLY), ("dj",), ("free",))


@pytest.fixture(scope="module")
def golden() -> dict:
    if not GOLDEN.is_file():
        pytest.fail(f"UNKNOWN: the golden file is missing ({GOLDEN}); nothing can be compared")
    return json.loads(GOLDEN.read_text(encoding="utf-8"))


def _same(got: dict[str, list], want: dict[str, list]) -> None:
    assert sorted(got) == sorted(want)
    for name in want:
        assert got[name] == want[name], name


def test_an_unrated_library_scores_as_before_in_every_profile_and_direction(db, golden):
    got = outputs_a(db)
    # A and the retired track are never suggested, and B only while it is not the bridge's target
    assert len(got) == 16 and {name.split("|")[0]: len(rows) for name, rows in got.items()} == {"next": 14, "bridge": 13}
    for mode in ("next", "bridge"):  # and neither the profile nor the direction moves an unrated library
        assert all(rows == got[f"{mode}|dj|free"] for name, rows in got.items() if name.startswith(mode))
    _same(got, golden["A"])


def test_a_therapy_library_scores_as_before_whatever_it_rated(db, golden):
    got = outputs_b(db)
    assert len(got) == 8
    for mode in ("next", "bridge"):
        assert all(rows == got[f"{mode}|therapy|free"] for name, rows in got.items() if name.startswith(mode))
    _same(got, golden["B"])


def test_the_free_direction_scores_an_energy_rated_library_as_before(db, golden):
    got = outputs_c(db)
    assert sorted(got) == ["bridge|dj|free", "next|dj|free"]
    _same(got, golden["C"])
