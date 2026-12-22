"""«Αυτόματη μίξη»: POST /api/transitions/auto, the flow order and the set-less recommend route (hermetic)."""
from __future__ import annotations

import itertools

from sqlalchemy import text
from sqlmodel import Session

from app.models import DuplicateGroup, DuplicateGroupTrack, Track, TrackDJProfile
from app.services.automix import flow_order, tempo_seed
from app.services.set_reorder import MOVE_COST, Problem, arc_cost, edge

_paths = itertools.count()
NEED_TWO = "Χρειάζονται τουλάχιστον δύο κομμάτια με αρχείο."


def _engine():
    from app.db import get_engine
    return get_engine()


def _track(missing: bool = False, melody: int | None = None, **kw) -> int:
    n = next(_paths)
    with Session(_engine(), expire_on_commit=False) as session:
        track = Track(absolute_path=f"/x/am-{n}.wav", file_name=f"am-{n}.wav", missing=missing, **kw)
        session.add(track)
        session.commit()
        if melody is not None:
            session.add(TrackDJProfile(track_id=track.id, melody=melody))
            session.commit()
        return track.id


def _set(client, track_ids: list[int]) -> int:
    set_id = client.post("/api/sets", json={"title": "Set"}).json()["id"]
    for tid in track_ids:
        assert client.post(f"/api/sets/{set_id}/tracks", json={"track_id": tid}).status_code == 200
    return set_id


def _counts() -> tuple[int, int, int]:
    with _engine().connect() as conn:
        return tuple(conn.execute(text(f"SELECT COUNT(*) FROM {name}")).scalar_one()
                     for name in ("sets", "set_transitions", "audit_log"))


def _plan(client, ids: list[int], **kw):
    return client.post("/api/transitions/auto", json={"track_ids": ids, **kw})


def test_plan_resolves_auto_for_each_neighbour_pair_and_writes_nothing(client):
    ids = [_track(bpm=140.0, key_text="9A", duration=300.0), _track(bpm=141.0, key_text="9A", duration=280.0),
           _track(bpm=160.0, key_text="3B", duration=260.0), _track(bpm=159.0, key_text="4B", duration=250.0)]
    set_id = _set(client, ids)
    from_set = client.get(f"/api/sets/{set_id}/transitions").json()["transitions"]
    before = _counts()
    response = _plan(client, ids)
    assert response.status_code == 200
    body = response.json()
    assert body["track_ids"] == ids and body["skipped"] == []
    assert body["sorted"] is False and body["sort_refused"] is None
    assert body["before"] is None and body["after"] is None
    assert len(body["transitions"]) == len(from_set) == 3
    for got, want in zip(body["transitions"], from_set):
        assert got["set_id"] == 0
        assert {k: v for k, v in got.items() if k != "set_id"} == {k: v for k, v in want.items() if k != "set_id"}
    assert _plan(client, ids).json() == body
    assert _counts() == before


def test_plan_drops_unknown_missing_and_repeated_ids(client):
    a, b, c = (_track(bpm=140.0, duration=300.0) for _ in range(3))
    gone = _track(missing=True, bpm=140.0, duration=300.0)
    body = _plan(client, [a, 999_999, b, a, gone, c, b]).json()
    assert body["track_ids"] == [a, b, c]
    assert body["skipped"] == [999_999, gone]
    assert [(t["from_track_id"], t["to_track_id"]) for t in body["transitions"]] == [(a, b), (b, c)]
    for ids in ([a, gone], [a], []):
        response = _plan(client, ids)
        assert response.status_code == 422
        assert response.json()["detail"] == NEED_TWO


def test_sort_is_a_permutation_and_deterministic(client):
    ids = [_track(bpm=140.0 if i % 2 == 0 else 150.0, duration=300.0) for i in range(12)]
    first = _plan(client, ids, sort=True).json()
    assert _plan(client, ids, sort=True).json() == first
    assert sorted(first["track_ids"]) == sorted(ids) and len(first["track_ids"]) == 12
    assert first["sorted"] is True and first["sort_refused"] is None
    assert first["before"]["jumps"] == 11 and first["after"]["jumps"] == 1
    assert first["before"]["transitions"] == first["after"]["transitions"] == 11
    assert [(t["from_track_id"], t["to_track_id"]) for t in first["transitions"]] == list(
        zip(first["track_ids"], first["track_ids"][1:]))


def test_sort_keeps_a_given_order_nothing_beats(client):
    ids = [_track(bpm=140.0, key_text="8A", duration=300.0) for _ in range(5)]
    body = _plan(client, ids, sort=True).json()
    assert body["sorted"] is False and body["sort_refused"] == "no_gain"
    assert body["track_ids"] == ids
    assert body["before"] is not None and body["before"] == body["after"]


def test_sort_is_refused_over_the_cap(client, monkeypatch):
    monkeypatch.setattr("app.api.set_reorder.MAX_REORDER_ROWS", 3)
    ids = [_track(bpm=140.0 if i % 2 else 150.0, duration=300.0) for i in range(4)]
    body = _plan(client, ids, sort=True).json()
    assert body["sort_refused"] == "too_many" and body["sorted"] is False
    assert body["track_ids"] == ids
    assert body["before"] is None and body["after"] is None


def test_profile_therapy_reads_no_melody(client):
    ids = [_track(bpm=140.0, key_text="8A", duration=300.0, melody=2),
           _track(bpm=141.0, key_text="3B", duration=300.0, melody=2)]
    dj = _plan(client, ids).json()["transitions"][0]
    therapy = _plan(client, ids, profile="therapy").json()["transitions"][0]
    assert (dj["resolved_preset"], dj["bars"]) == ("bass_swap", 48)
    assert (therapy["resolved_preset"], therapy["bars"]) == ("bass_swap", 8)


def _problem(pair: list[list[float]]) -> Problem:
    n = len(pair)
    return Problem(pair=pair, jump=[[False] * n for _ in range(n)], bands=[None] * n)


def test_flow_order_unit():
    # Row 2 → 0 → 3 → 1 scores best; the given order scores worst.
    pair = [[0, 0, 0, 9], [0, 0, 0, 0], [9, 0, 0, 0], [0, 9, 0, 0]]
    problem = _problem([[float(x) for x in row] for row in pair])
    order, changed = flow_order(problem, [140.0, 150.0, 130.0, 145.0])
    assert sorted(order) == [0, 1, 2, 3] and changed is True
    total = lambda o: sum(edge(problem, a, b) for a, b in zip(o, o[1:]))  # noqa: E731
    assert total(order) >= total([0, 1, 2, 3])
    flat = _problem([[1.0] * 4 for _ in range(4)])
    assert flow_order(flat, [150.0, 140.0, 130.0, 120.0]) == ([0, 1, 2, 3], False)
    assert tempo_seed([150.0, None, 140.0, 0.0, 140.0]) == [2, 4, 0, 1, 3]


def test_problem_move_cost_default_is_todays():
    problem = Problem(pair=[[0.0, 0.0], [0.0, 0.0]], jump=[[False, False], [False, False]], bands=[None, None])
    assert problem.move_cost == MOVE_COST
    assert arc_cost(problem, 0, 1) == MOVE_COST
    free = Problem(pair=[[0.0, 0.0], [0.0, 0.0]], jump=[[False, False], [False, False]], bands=[None, None],
                   move_cost=0.0)
    assert arc_cost(free, 0, 1) == 0.0


def test_recommend_route_takes_exclude_ids_with_their_duplicate_copies(client):
    a = _track(bpm=140.0, key_text="8A", duration=300.0)
    x = _track(bpm=140.0, key_text="8A", duration=300.0)
    x_copy = _track(bpm=141.0, key_text="8A", duration=300.0)
    x_edit = _track(bpm=140.0, key_text="8A", duration=300.0)
    other = _track(bpm=141.0, key_text="8A", duration=300.0)
    with Session(_engine()) as session:
        group = DuplicateGroup(status="needs_review")
        session.add(group)
        session.commit()
        session.refresh(group)
        for track_id, role in ((x, None), (x_copy, None), (x_edit, "different_edit")):
            session.add(DuplicateGroupTrack(group_id=group.id, track_id=track_id, role=role))
        session.commit()

    def listed(**body) -> list[int]:
        response = client.post("/api/recommend", json={"after_track_id": a, **body})
        assert response.status_code == 200
        return [row["track_id"] for row in response.json()]

    plain = listed()
    assert x in plain
    without = listed(exclude_ids=[x])
    assert x not in without and x_copy not in without
    assert x_edit in without and other in without
    assert client.post("/api/recommend", json={"after_track_id": a, "exclude_ids": list(range(2001))}).status_code == 422
    assert listed(exclude_ids=[]) == plain
