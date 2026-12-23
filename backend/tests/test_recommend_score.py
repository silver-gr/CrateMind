"""POST /api/recommend/score: the numbers of today's suggestions for the tracks named, however many."""
from __future__ import annotations

import pytest
from sqlmodel import Session, select

import app.db as dbmod
from app.api.tracks import LIST_LIMIT_MAX
from app.models import DuplicateGroup, DuplicateGroupTrack, PlayEvent, Track, TrackDJProfile
from app.schemas import ScoreTracksQuery
from tests.test_recommender_stage3_golden import NOTES, RATINGS, UNRATED, _build

SAME = ("match", "score", "bpm_delta_pct", "reasons")


@pytest.fixture
def library(client):
    """The golden library with its ratings and notes; then 17, a copy of A, 18, a missing file, 19 «avoid», 20 played today."""
    with Session(dbmod.get_engine()) as db:
        _build(db, UNRATED, RATINGS, NOTES)
        for n in range(17, 21):
            db.add(Track(id=n, absolute_path=f"/golden/{n}.wav", bpm=146.0, key_text="8A", missing=n == 18))
        group = DuplicateGroup(status="needs_review")
        db.add(group)
        db.commit()
        db.refresh(group)
        db.add_all([DuplicateGroupTrack(group_id=group.id, track_id=1, role="master"),
                    DuplicateGroupTrack(group_id=group.id, track_id=17, role="duplicate"),
                    TrackDJProfile(track_id=19, personal_status="avoid"), PlayEvent(track_id=20)])
        db.commit()
    return client


def _score(client, ids, after=1, **more):
    return client.post("/api/recommend/score", json={"after_track_id": after, "track_ids": list(ids), **more})


@pytest.mark.parametrize("profile", ["dj", "therapy"])
def test_score_route(library, profile):
    suggested = library.post("/api/recommend", json={"after_track_id": 1, "limit": 96, "profile": profile}).json()
    answer = _score(library, [*range(1, 21), 999], reasons=True, profile=profile).json()
    rows = {row["track_id"]: row for row in answer["items"]}
    assert answer["after_track_id"] == 1
    assert len(suggested) == 15
    for row in suggested:
        assert {key: rows[row["track_id"]][key] for key in SAME} == {key: row[key] for key in SAME}, row["track_id"]
    # What today's suggestions leave out has a number too: 16 is retired, 19 avoid. A (1), its copy (17), the missing file (18)
    # and an id nobody has (999) get no row.
    assert rows.keys() == {row["track_id"] for row in suggested} | {16, 19}
    assert any("noted A→this worked" in line for line in rows[13]["reasons"])
    assert any("δεν δούλεψε" in line for line in rows[14]["reasons"])
    assert "- played recently" in rows[20]["reasons"]


def test_only_the_tracks_named_and_reasons_only_when_asked(library):
    assert [set(row) for row in _score(library, [3, 3, 4]).json()["items"]] == [{"track_id", "match", "score", "bpm_delta_pct"}] * 2
    assert _score(library, [1, 17]).json() == {"after_track_id": 1, "items": []}


def test_what_it_refuses_and_that_it_writes_nothing(library):
    assert _score(library, [2], after=999).status_code == 404
    assert _score(library, []).status_code == 422
    assert ScoreTracksQuery.model_json_schema()["properties"]["track_ids"]["maxItems"] == LIST_LIMIT_MAX
    assert _score(library, range(1, LIST_LIMIT_MAX + 2)).status_code == 422
    with Session(dbmod.get_engine()) as db:
        assert len(db.exec(select(PlayEvent)).all()) == 1


def test_a_whole_list_in_one_request(client, low_variable_limit):
    with Session(dbmod.get_engine()) as db:
        db.add_all([Track(id=n, absolute_path=f"/many/{n}.wav", bpm=140 + n % 20, missing=False) for n in range(1, 5002)])
        db.commit()
    assert len(_score(client, range(1, 5002)).json()["items"]) == 5000
