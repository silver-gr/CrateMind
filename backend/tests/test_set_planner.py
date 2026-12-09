"""«Αυτόματο set»: the planner on hand-built libraries, its route and the create route."""
from __future__ import annotations

import json
import random
from datetime import UTC, datetime, timedelta

import numpy as np
from sqlmodel import Session, select

import app.db as dbmod
from app.models import (
    AuditLog, DJSet, DuplicateGroup, DuplicateGroupTrack, PlayEvent, SetTrack, Track, TrackDJProfile,
)
from app.services import recommender, set_planner
from app.services.set_planner import PlanOptions, arc_band, plan

KEYS = ["8A", "9A", "7A", "8B"]


def _track(db, n, bpm=145.0, key="8A", artist=None, duration=400.0, **profile) -> Track:
    artist = artist or f"Artist {n}"
    t = Track(absolute_path=f"/fixture/{n}.wav", file_name=f"{n}.wav", bpm=bpm, key_text=key, artist=artist,
              title=f"Title {n}", artist_normalized=artist.casefold(), duration=duration, missing=False)
    db.add(t)
    db.commit()
    db.refresh(t)
    if profile:
        db.add(TrackDJProfile(track_id=t.id, **profile))
        db.commit()
    return t


def _ids(result):
    return [row["track_id"] for row in result["rows"]]


def _banded(db, per_band=4):
    """Tracks of every energy band at one tempo and key, each by its own artist."""
    tracks = []
    for band, value in enumerate((2, 4, 6, 8, 10), start=1):
        for j in range(per_band):
            tracks.append(_track(db, f"b{band}-{j}", energy=value, personal_status="approved"))
    return tracks


def test_arc_band_follows_each_preset():
    assert [arc_band("journey", s) for s in (0, 0.3, 0.6, 0.85, 1)] == [2, 4, 5, 5, 3]
    assert [arc_band("rising", s) for s in (0, 0.5, 1)] == [2, 4, 5]
    assert [arc_band("peak_first", s) for s in (0, 0.75, 1)] == [5, 5, 4]
    assert arc_band("steady", 0.5, 4) == 4 and arc_band("steady", 0.5, None) == 3


def test_plan_follows_the_energy_arc(db):
    tracks = _banded(db)
    result = plan(db, PlanOptions(tracks[0].id, track_count=8, arc="journey"))
    rows = result["rows"]
    assert len(rows) == 8 and not result["summary"]["short"]
    assert [r["energy_band"] for r in rows[1:]] == [r["target_band"] for r in rows[1:]]
    assert [r["target_band"] for r in rows[1:]] == [arc_band("journey", i / 7) for i in range(1, 8)]
    assert result["summary"]["on_arc"] == 7
    # every row after the start keeps the recommender's reasons, the arc's own among them
    assert all(any(reason.startswith("+ energy band on target") for reason in r["reasons"]) for r in rows[1:])


def test_limits_are_honoured(db):
    start = _track(db, "start", bpm=145.0, energy=4)
    rng = random.Random(7)
    for n in range(60):
        _track(db, n, bpm=round(rng.uniform(135, 156), 1), key=rng.choice(KEYS),
               artist=f"Artist {n % 6}", energy=rng.choice((2, 4, 6, 8, 10)))
    result = plan(db, PlanOptions(start.id, track_count=12, bpm_drift=3.0))
    bpms = [r["bpm"] for r in result["rows"]]
    assert all(142.0 - 1e-9 <= b <= 148.0 + 1e-9 for b in bpms)
    assert all(abs(b - a) / a <= set_planner.STEP_LIMIT + 1e-9 for a, b in zip(bpms, bpms[1:]))
    artists = [r["artist"] for r in result["rows"]]
    assert all(a != b for a, b in zip(artists, artists[1:]))
    assert len(set(_ids(result))) == len(result["rows"])
    assert result["summary"]["bound_misses"] == 0


def test_exclusions(db):
    start = _track(db, "start", personal_status="approved")
    retired = _track(db, "retired", personal_status="retired")
    avoid = _track(db, "avoid", personal_status="avoid")
    played = _track(db, "played", personal_status="weapon")
    in_set = _track(db, "in-set", personal_status="weapon")
    unrated = _track(db, "unrated")
    testing = _track(db, "testing", personal_status="testing", energy=6)
    copy_a = _track(db, "copy-a", personal_status="weapon")
    copy_b = _track(db, "copy-b", personal_status="weapon")
    no_bpm = _track(db, "no-bpm", bpm=None, personal_status="weapon")
    rated = [_track(db, f"rated{i}", energy=6, personal_status="approved") for i in range(3)]
    db.add(PlayEvent(track_id=played.id, played_at=datetime.now(UTC) - timedelta(days=2)))
    dj_set = DJSet(title="Old")
    db.add(dj_set)
    db.commit()
    db.add(SetTrack(set_id=dj_set.id, position=0, track_id=in_set.id))
    group = DuplicateGroup(status="needs_review")
    db.add(group)
    db.commit()
    db.add_all([DuplicateGroupTrack(group_id=group.id, track_id=copy_a.id, role="master"),
                DuplicateGroupTrack(group_id=group.id, track_id=copy_b.id, role="duplicate")])
    db.commit()

    everything = _ids(plan(db, PlanOptions(start.id, track_count=20)))
    assert retired.id not in everything and avoid.id not in everything and no_bpm.id not in everything
    assert played.id in everything and in_set.id in everything
    assert (copy_a.id in everything) != (copy_b.id in everything)  # one copy of a duplicate group

    fresh = _ids(plan(db, PlanOptions(start.id, track_count=20, exclude_played_days=7, exclude_in_sets=True)))
    assert played.id not in fresh and in_set.id not in fresh
    approved = _ids(plan(db, PlanOptions(start.id, track_count=20, approved_only=True)))
    assert unrated.id not in approved and testing.id not in approved
    rated_only = _ids(plan(db, PlanOptions(start.id, track_count=20, energy_rated_only=True)))
    assert set(rated_only[1:]) == {testing.id, *(t.id for t in rated)}


def test_same_input_gives_the_same_plan(db):
    rng = random.Random(3)
    start = _track(db, "start", energy=4)
    for n in range(50):
        _track(db, n, bpm=rng.choice((144.0, 145.0, 146.0, 147.0)), key=rng.choice(KEYS), artist=f"A{n % 9}",
               energy=rng.choice((2, 4, 6, 8, 10)), personal_status=rng.choice(("weapon", "approved", "testing")))
    first = plan(db, PlanOptions(start.id, minutes=60, arc="rising"))
    second = plan(db, PlanOptions(start.id, minutes=60, arc="rising"))
    assert _ids(first) == _ids(second)
    assert [r["reasons"] for r in first["rows"]] == [r["reasons"] for r in second["rows"]]


def test_end_track_closes_the_plan_by_count_and_by_minutes(db):
    start = _track(db, "start", bpm=140.0, key="8A")
    end = _track(db, "end", bpm=146.0, key="10A")
    for n in range(30):
        _track(db, n, bpm=140.0 + (n % 7), key=KEYS[n % 4], duration=360.0)
    by_count = plan(db, PlanOptions(start.id, end_track_id=end.id, track_count=6, bpm_drift=2.0))
    assert _ids(by_count)[0] == start.id and _ids(by_count)[-1] == end.id and len(by_count["rows"]) == 6
    assert by_count["rows"][-2]["into_end"] and not by_count["summary"]["short"]
    by_minutes = plan(db, PlanOptions(start.id, end_track_id=end.id, minutes=40))
    assert _ids(by_minutes)[-1] == end.id
    assert by_minutes["summary"]["duration_seconds"] >= 40 * 60


def test_minutes_fill_the_length(db):
    start = _track(db, "start")
    for n in range(20):
        _track(db, n, duration=300.0)
    result = plan(db, PlanOptions(start.id, minutes=30))
    assert result["summary"]["duration_seconds"] >= 1800 and len(result["rows"]) == 6


def test_a_plan_the_limits_cut_short_says_so(db):
    start = _track(db, "start", bpm=145.0)
    _track(db, "near", bpm=146.0)
    _track(db, "far", bpm=160.0)
    result = plan(db, PlanOptions(start.id, track_count=5))
    assert result["summary"]["short"] and len(result["rows"]) == 2


def test_bounded_search_equals_scoring_every_track(db):
    """The k best edges the bounded search returns are exactly the k best of a full exact scoring."""
    rng = random.Random(11)
    for n in range(80):
        _track(db, n, bpm=rng.choice((72.0, 140.0, 143.0, 145.0, 148.0, 290.0, None)), key=rng.choice(KEYS + [None]),
               energy=rng.choice((None, 2, 4, 6, 8, 10)), darkness=rng.choice((None, 2, 10)),
               melody=rng.choice((None, 2, 8)), set_role=rng.choice((None, "bridge", "opener")),
               personal_status=rng.choice(("weapon", "approved", "testing", "unknown")), weirdness=rng.choice((None, 9)))
    opts = PlanOptions(1, track_count=5)
    lib = set_planner._load(db, opts)
    for prev in range(0, 80, 7):
        for end in (None, 3):
            if end == prev or np.isnan(lib.bpm[prev]):
                continue
            mask = lib.eligible.copy()
            mask[prev] = False
            if end is not None:
                mask[end] = False
            stats = {"scored": 0, "bound_misses": 0}
            got = set_planner._best_edges(lib, prev, mask, 4, end, 5, stats)
            ctx = set_planner._context(lib, prev, 4, end)
            full = sorted(((set_planner._exact(lib, ctx, int(i))[0], lib.tracks[int(i)].id, int(i))
                           for i in np.flatnonzero(mask)), key=lambda r: (-r[0], r[1]))[:5]
            assert [e.index for e in got] == [i for _, _, i in full]
            assert stats["bound_misses"] == 0


def test_route_plans_and_refuses_therapy_and_bad_input(client):
    with Session(dbmod.get_engine()) as db:
        start = _track(db, "start")
        for n in range(5):
            _track(db, n)
        start_id = start.id
    res = client.post("/api/set-plan", json={"start_track_id": start_id, "track_count": 4})
    assert res.status_code == 200
    body = res.json()
    assert len(body["rows"]) == 4 and body["rows"][0]["track_id"] == start_id
    assert client.post("/api/set-plan", json={"start_track_id": start_id, "track_count": 4,
                                              "profile": "therapy"}).status_code == 422
    missing = client.post("/api/set-plan", json={"start_track_id": start_id})
    assert missing.status_code == 422 and "λεπτά" in missing.json()["detail"]
    assert client.post("/api/set-plan", json={"start_track_id": 9999, "minutes": 60}).status_code == 422
    with Session(dbmod.get_engine()) as db:
        assert db.exec(select(DJSet)).all() == []  # the plan writes nothing


def test_create_saves_a_new_set_in_order_and_audits(client):
    with Session(dbmod.get_engine()) as db:
        ids = [_track(db, n).id for n in range(4)]
    old = client.post("/api/sets", json={"title": "Old"}).json()
    order = [ids[2], ids[0], ids[3]]
    res = client.post("/api/set-plan/create", json={"title": "  Αυτόματο  ", "track_ids": order,
                                                    "target_duration": 90, "arc": "journey"})
    assert res.status_code == 200
    created = res.json()
    assert created["title"] == "Αυτόματο" and created["target_energy_arc"] == "journey" and created["id"] != old["id"]
    stored = client.get(f"/api/sets/{created['id']}").json()
    assert [row["track"]["id"] for row in stored["tracks"]] == order
    assert client.get(f"/api/sets/{old['id']}").json()["tracks"] == []
    with Session(dbmod.get_engine()) as db:
        entry = db.exec(select(AuditLog).where(AuditLog.action == "set.create_from_plan")).one()
        assert json.loads(entry.after_json)["track_ids"] == order
    assert client.post("/api/set-plan/create", json={"title": "x", "track_ids": [ids[0], ids[0]]}).status_code == 422
    assert client.post("/api/set-plan/create", json={"title": "x", "track_ids": [ids[0], 9999]}).status_code == 404
    assert client.post("/api/set-plan/create", json={"title": " ", "track_ids": [ids[0]]}).status_code == 400
    assert len(client.get("/api/sets").json()) == 2


def test_status_prior_is_read_from_the_recommender():
    assert set_planner._status_points("weapon") > set_planner._status_points("approved") > 0
    assert set_planner._status_points("unknown") == 0
    assert recommender.key_fit("8a", "8a")[0] == set_planner._KEY[set_planner._CAM_INDEX["8a"], set_planner._CAM_INDEX["8a"]]


def test_the_tempo_turns_towards_the_end_track_in_time(db):
    """A far end track is reached: the plan leaves the start's tempo early enough, never more than one step a time."""
    start = _track(db, "start", bpm=140.0, personal_status="weapon")
    end = _track(db, "end", bpm=160.0)
    for n in range(12):  # a crowd of strong tracks at the start's tempo that would hold a greedy plan there
        _track(db, f"stay{n}", bpm=140.0, personal_status="weapon")
    for bpm in range(141, 160):
        _track(db, f"ramp{bpm}", bpm=float(bpm))
    result = plan(db, PlanOptions(start.id, end_track_id=end.id, track_count=10, bpm_drift=None))
    bpms = [r["bpm"] for r in result["rows"]]
    assert _ids(result)[-1] == end.id and not result["summary"]["short"]
    assert all(abs(b - a) / a <= set_planner.STEP_LIMIT + 1e-9 for a, b in zip(bpms, bpms[1:]))


def test_a_half_tempo_track_keeps_the_plan_going(db):
    """The corridor is read at the start's octave: after a 70 BPM track (mixed as 140) the plan goes on at 140."""
    start = _track(db, "start", bpm=140.0)
    half = _track(db, "half", bpm=70.0, personal_status="weapon")
    for n in range(8):
        _track(db, n, bpm=140.0)
    result = plan(db, PlanOptions(start.id, track_count=6, bpm_drift=2.0))
    assert _ids(result)[1] == half.id and not result["summary"]["short"] and len(result["rows"]) == 6


def test_an_end_track_with_an_ineligible_fastest_track(db):
    """`_hops_to_end` looks up only the tempos it counted: a retired or excluded track faster than every eligible one
    (once an IndexError, so a 500) is simply never a step."""
    start = _track(db, "start", bpm=140.0, personal_status="approved")
    end = _track(db, "end", bpm=142.0, personal_status="approved")
    for n in range(6):
        _track(db, n, bpm=141.0, personal_status="approved")
    _track(db, "fast-retired", bpm=180.0, personal_status="retired")
    _track(db, "fast-unrated", bpm=181.0)
    for opts in (PlanOptions(start.id, end_track_id=end.id, track_count=5),
                 PlanOptions(start.id, end_track_id=end.id, track_count=5, approved_only=True)):
        result = plan(db, opts)
        assert _ids(result)[-1] == end.id and not result["summary"]["short"]


def test_a_half_tempo_end_track_bounds_the_corridor_at_its_mixed_tempo(db):
    """An end stored at 70 (mixed as 140) after a 150 start: the corridor is 136-154 with ±4, not 66-154."""
    start = _track(db, "start", bpm=150.0)
    end = _track(db, "end", bpm=70.0)
    for bpm in (146.0, 142.0, 140.0, 139.0):
        for j in range(2):
            _track(db, f"r{bpm}-{j}", bpm=bpm)
    for bpm in (135.0, 131.0, 127.0, 123.0, 119.0):  # strong tracks below the corridor that would pull the plan down
        for j in range(3):
            _track(db, f"low{bpm}-{j}", bpm=bpm, personal_status="weapon")
    result = plan(db, PlanOptions(start.id, end_track_id=end.id, minutes=50, bpm_drift=4.0))
    assert _ids(result)[-1] == end.id
    assert all(136.0 - 1e-9 <= r["bpm"] <= 154.0 + 1e-9 for r in result["rows"][:-1])
    assert set_planner._octave(70.0, 150.0) == 140.0 and set_planner._octave(280.0, 150.0) == 140.0


def test_a_plan_in_minutes_stops_at_the_track_cap(db):
    """In minutes a plan never has more rows than «Δημιουργία set» takes, with or without an end track, and a plan
    the cap stopped says so (`capped`)."""
    start = _track(db, "start", bpm=140.0, duration=420.0)
    end = _track(db, "end", bpm=150.0, duration=420.0)  # five steps away: the plan must turn before the cap
    for n in range(set_planner.MAX_TRACKS + 10):
        _track(db, n, bpm=140.0, duration=420.0, personal_status="weapon")
    for bpm in (142.0, 144.0, 146.0, 148.0):
        _track(db, f"ramp{bpm}", bpm=bpm, duration=420.0)
    free = plan(db, PlanOptions(start.id, minutes=set_planner.MAX_MINUTES, bpm_drift=None))
    assert len(free["rows"]) == set_planner.MAX_TRACKS and free["summary"]["capped"] and free["summary"]["short"]
    closed = plan(db, PlanOptions(start.id, end_track_id=end.id, minutes=set_planner.MAX_MINUTES, bpm_drift=None))
    assert len(closed["rows"]) == set_planner.MAX_TRACKS and _ids(closed)[-1] == end.id
    assert closed["summary"]["capped"]
    whole = plan(db, PlanOptions(start.id, minutes=60))
    assert not whole["summary"]["capped"] and not whole["summary"]["short"]


def test_create_takes_a_plan_longer_than_the_asked_length(client):
    """A 600-minute plan ends past 600 minutes; «Δημιουργία set» saves it with its real length."""
    with Session(dbmod.get_engine()) as db:
        ids = [_track(db, n).id for n in range(set_planner.MAX_TRACKS)]
    res = client.post("/api/set-plan/create", json={"title": "Μεγάλο", "track_ids": ids, "target_duration": 640})
    assert res.status_code == 200 and res.json()["target_duration"] == 640
