"""«Βελτίωση σειράς»: the local search on hand-built problems, and the two routes on hand-built sets."""
import json
import random

from sqlmodel import Session, select

from app.models import AuditLog, DJSet, SetTrack, Track, TrackDJProfile, TrackPairNote
from app.services import set_reorder as sr
from app.services.set_reorder import Options, Problem, improve, score, tempo_shape


def chain_problem(n, good_order, bands=None, jump_bad=False):
    """A problem whose only good transitions follow `good_order`: +10 along it, -5 elsewhere."""
    pair = [[-5.0] * n for _ in range(n)]
    for a, b in zip(good_order, good_order[1:]):
        pair[a][b] = 10.0
    jump = [[jump_bad and pair[a][b] < 0 for b in range(n)] for a in range(n)]
    return Problem(pair=pair, jump=jump, bands=bands or [None] * n)


def random_problem(seed, n):
    rng = random.Random(seed)
    pair = [[rng.uniform(-10, 15) for _ in range(n)] for _ in range(n)]
    jump = [[rng.random() < 0.2 for _ in range(n)] for _ in range(n)]
    bands = [rng.choice([None, 1, 2, 3, 4, 5]) for _ in range(n)]
    return Problem(pair=pair, jump=jump, bands=bands)


def test_finds_the_good_chain_and_keeps_the_ends():
    good = [0, 3, 1, 4, 2, 5]
    problem = chain_problem(6, good)
    order = improve(problem, Options(keep_ends=True, max_shift=None))
    assert order == good
    assert score(problem, order) > score(problem, list(range(6)))


def test_keeps_pinned_rows_and_the_ends_in_place():
    problem = chain_problem(8, [7, 6, 5, 4, 3, 2, 1, 0])  # the best order is the set backwards
    order = improve(problem, Options(keep_ends=True, pinned=frozenset({3}), max_shift=None))
    assert order[0] == 0 and order[7] == 7 and order[3] == 3
    assert sorted(order) == list(range(8))
    free = improve(problem, Options(keep_ends=False, max_shift=None))
    assert free == [7, 6, 5, 4, 3, 2, 1, 0]


def test_honours_how_far_a_row_may_move():
    problem = chain_problem(12, [0, 11, 1, 10, 2, 9, 3, 8, 4, 7, 5, 6])
    original = score(problem, list(range(12)))
    found = []
    for shift in (2, 3):
        order = improve(problem, Options(keep_ends=False, max_shift=shift))
        assert all(abs(row - pos) <= shift for pos, row in enumerate(order)), (shift, order)
        assert order != list(range(12)) and score(problem, order) > original  # it did move rows, within the bound
        found.append(score(problem, order))
    assert found[1] > found[0]  # more room, a better order
    # Neighbour pairs only: a bound of one place still finds them, and moves nothing further.
    pairs = chain_problem(8, [1, 0, 3, 2, 5, 4, 7, 6])
    order = improve(pairs, Options(keep_ends=False, max_shift=1))
    assert order == [1, 0, 3, 2, 5, 4, 7, 6]


def test_is_deterministic():
    problem = random_problem(7, 30)
    options = Options(keep_ends=True, max_shift=6)
    assert improve(problem, options) == improve(problem, options)
    assert improve(problem, options, seed=1) == improve(problem, options, seed=1)


def test_never_scores_below_the_original():
    for seed in range(12):
        problem = random_problem(seed, 4 + seed * 3)
        for options in (Options(), Options(keep_ends=False, max_shift=None), Options(max_shift=2)):
            order = improve(problem, options)
            assert sorted(order) == list(range(problem.size))
            assert score(problem, order) >= score(problem, list(range(problem.size))) - 1e-9


def test_returns_the_original_when_nothing_beats_it():
    good = list(range(7))
    problem = chain_problem(7, good)
    assert improve(problem, Options(keep_ends=False, max_shift=None)) == good
    flat = Problem(pair=[[0.0, 0.0], [0.0, 0.0]], jump=[[False, False], [False, False]], bands=[None, None])
    assert improve(flat, Options(keep_ends=False)) == [0, 1]


def test_keeps_the_energy_arc():
    """The pairs pull the band-5 track to the start, the arc keeps it near the peak it had."""
    n = 7
    bands = [1, 2, 3, 5, 3, 2, 1]
    pair = [[0.0] * n for _ in range(n)]
    pair[0][3] = pair[3][1] = 3.0  # a small gain for opening on the peak track
    problem = Problem(pair=pair, jump=[[False] * n for _ in range(n)], bands=bands)
    order = improve(problem, Options(keep_ends=False, max_shift=None))
    assert order == list(range(n))
    # Without the arc (no bands), the same gain moves it.
    loose = Problem(pair=pair, jump=problem.jump, bands=[None] * n)
    assert improve(loose, Options(keep_ends=False, max_shift=None))[:3] == [0, 3, 1]


def test_tempo_shape_costs_a_row_far_from_the_curve():
    shape = tempo_shape([140, 141, 142, 150, 151, 152, None])
    assert shape[0][1] == 0.0  # within 2% of the curve there
    assert shape[0][5] > 0     # 140 where the curve is at 151
    assert shape[6] == [0.0] * 7  # no tempo, no cost
    assert tempo_shape([140, 280])[1][0] == 0.0  # half or double folds


def test_summary_counts_keys_jumps_and_moves():
    problem = chain_problem(4, [0, 2, 1, 3], jump_bad=True)
    facts = sr.PairFacts(
        compatible=[[None, True, False, None]] * 4,
        match=[[50, 60, 70, 80]] * 4,
        step=[[0.0] * 4] * 4,
    )
    before = sr.summary([0, 1, 2, 3], problem, facts)
    assert before["key_known"] == 2 and before["key_compatible"] == 1 and before["key_share"] == 0.5
    assert before["jumps"] == 3 and before["moved"] == 0
    after = sr.summary([0, 2, 1, 3], problem, facts)
    assert after["jumps"] == 0 and after["moved"] == 2 and after["max_shift"] == 1


# --- routes -------------------------------------------------------------------------------------------------------

KEYS = ["8A", "1A", "9A", "2A", "10A", "3A"]  # 8A-9A-10A and 1A-2A-3A are chains; their mix clashes


def seed_set(client):
    from app.db import get_engine
    with Session(get_engine()) as s:
        s.add(DJSet(id=1, title="Night", notes="keep"))
        for i, key in enumerate(KEYS):
            s.add(Track(id=i + 1, absolute_path=f"/fixture/{i}.wav", artist=f"A{i}", title=f"T{i}",
                        bpm=145.0 + (i % 2) * 0.5, key_text=key, duration=300))
            s.add(TrackDJProfile(track_id=i + 1, personal_status="approved"))
        s.commit()
        s.add_all([SetTrack(set_id=1, position=10 * i, track_id=i + 1, note=f"n{i}") for i in range(6)])
        s.commit()


def library_rows():
    """Every row the proposal could touch: the sets, their rows with notes, and the audit log."""
    from app.db import get_engine
    with Session(get_engine()) as s:
        return (
            [(d.id, d.title, d.notes) for d in s.exec(select(DJSet).order_by(DJSet.id)).all()],
            [(r.set_id, r.position, r.track_id, r.note) for r in s.exec(select(SetTrack).order_by(SetTrack.set_id, SetTrack.position)).all()],
            len(s.exec(select(AuditLog)).all()),
        )


def test_proposal_route_reads_only_and_improves_the_keys(client):
    seed_set(client)
    before = library_rows()
    res = client.get("/api/sets/1/order-proposal", params={"keep_ends": "false", "max_shift": 1000})
    assert res.status_code == 200
    body = res.json()
    assert sorted(body["order"]) == list(range(6))
    assert body["before"]["key_compatible"] < body["after"]["key_compatible"]
    assert body["after"]["score"] >= body["before"]["score"]
    assert len(body["transitions_after"]) == 5
    assert [r["key"] for r in body["rows"]] == KEYS
    assert [r["position"] for r in body["rows"]] == [0, 10, 20, 30, 40, 50]
    # nothing was written: no set, no row, no note, no audit row
    assert library_rows() == before
    assert [t["track"]["id"] for t in client.get("/api/sets/1").json()["tracks"]] == [1, 2, 3, 4, 5, 6]


def test_proposal_route_honours_pins_and_ends(client):
    seed_set(client)
    body = client.get("/api/sets/1/order-proposal", params={"pinned": [20], "free": "true"}).json()
    assert body["order"][0] == 0 and body["order"][5] == 5 and body["order"][2] == 2
    assert body["order"] != list(range(6))  # the free rows did move around the held ones
    assert body["pinned"] == [20] and body["keep_ends"] is True and body["free_rows"] == 3
    assert client.get("/api/sets/99/order-proposal").status_code == 404


def test_free_needs_no_row_count_and_a_shift_has_no_ceiling(client):
    seed_set(client)
    free = client.get("/api/sets/1/order-proposal", params={"keep_ends": "false", "free": "true"}).json()
    wide = client.get("/api/sets/1/order-proposal", params={"keep_ends": "false", "max_shift": 5000})
    assert wide.status_code == 200 and wide.json()["order"] == free["order"]
    assert client.get("/api/sets/1/order-proposal", params={"max_shift": 0}).status_code == 422


def test_too_few_free_rows_say_so(client):
    """Three rows with the ends kept leave one to move: the route says how many were free."""
    seed_set(client)
    body = client.get("/api/sets/1/order-proposal", params={"pinned": [10, 20, 30]}).json()
    assert body["free_rows"] == 1 and body["order"] == list(range(6))


def test_an_option_change_reuses_the_numbers_until_a_write(client, monkeypatch):
    from app.api import set_reorder as route
    seed_set(client)
    calls = []
    real = route.build
    monkeypatch.setattr(route, "build", lambda *a, **k: calls.append(1) or real(*a, **k))
    route._BUILT.clear()
    client.get("/api/sets/1/order-proposal")
    client.get("/api/sets/1/order-proposal", params={"free": "true"})
    assert len(calls) == 1
    from app.db import get_engine
    with Session(get_engine()) as s:
        s.add(TrackPairNote(from_track_id=1, to_track_id=2, rating=5))
        s.commit()
    client.get("/api/sets/1/order-proposal")
    assert len(calls) == 2


def test_a_replaced_question_answers_409_and_its_search_stops(client, monkeypatch):
    """A newer question for the same set (the dialog's next option) replaces a queued or running one."""
    from app.api import set_reorder as route
    seed_set(client)
    real = route.improve
    stops = []

    def newer_meanwhile(problem, options, stop=None, **k):
        route._LATEST[1] += 1000  # a newer question for set 1 arrives during this search
        stops.append(stop())
        return real(problem, options, stop=stop, **k)

    monkeypatch.setattr(route, "improve", newer_meanwhile)
    res = client.get("/api/sets/1/order-proposal")
    assert res.status_code == 409 and res.json()["detail"] == route.REPLACED
    assert stops == [True]
    monkeypatch.setattr(route, "improve", real)
    assert client.get("/api/sets/1/order-proposal").status_code == 200  # the next question is answered


def test_a_stop_ends_the_search_early():
    problem = random_problem(3, 40)
    asked = []
    order = improve(problem, Options(keep_ends=False, max_shift=None), stop=lambda: asked.append(1) or True)
    assert len(asked) == 1 and sorted(order) == list(range(40))
    assert improve(problem, Options(keep_ends=False, max_shift=None), stop=lambda: False) == improve(
        problem, Options(keep_ends=False, max_shift=None))


def test_a_set_over_the_cap_is_refused_in_greek(client, monkeypatch):
    from app.api import set_reorder as route
    seed_set(client)
    monkeypatch.setattr(route, "MAX_REORDER_ROWS", 5)
    res = client.get("/api/sets/1/order-proposal")
    assert res.status_code == 422 and "έως 5 κομμάτια" in res.json()["detail"]


def test_two_texture_tracks_are_no_key_clash_in_the_dj_profile(client):
    """8A → 1A clashes, unless both are rated «υφή» (as Set Builder's key flag and «Αυτόματο» read it)."""
    from app.api.set_reorder import build
    from app.db import get_engine
    seed_set(client)
    with Session(get_engine()) as s:
        tracks = [s.get(Track, i) for i in range(1, 7)]
        _, plain = build(s, tracks)
        for track_id in (1, 2):
            s.get(TrackDJProfile, track_id).melody = 2
        s.commit()
        _, texture = build(s, tracks)
        _, therapy = build(s, tracks, dj=False)
    assert plain.compatible[0][1] is False
    assert texture.compatible[0][1] is True and texture.compatible[1][0] is True
    assert texture.compatible[0][3] is False  # one «υφή» side keeps the clash
    assert therapy.compatible[0][1] is False


def test_a_noted_clash_is_scored(client):
    """The newest pair note counts: a 1/5 note on a pair keeps the search from putting it together."""
    from app.api.set_reorder import build
    from app.db import get_engine
    seed_set(client)
    with Session(get_engine()) as s:
        tracks = [s.get(Track, i) for i in range(1, 7)]
        plain, _ = build(s, tracks)
        s.add(TrackPairNote(from_track_id=1, to_track_id=3, rating=5))
        s.add(TrackPairNote(from_track_id=1, to_track_id=3, rating=1))
        s.commit()
        noted, _ = build(s, tracks)
    assert noted.pair[0][2] == plain.pair[0][2] - 8  # the newest note (1/5) wins: -(6 + 2)


def test_save_route_makes_a_new_set_and_leaves_the_original(client):
    seed_set(client)
    order = [0, 30, 10, 20, 40, 50]
    ids = [1, 4, 2, 3, 5, 6]
    res = client.post("/api/sets/1/order-proposal/save", json={"ordered_positions": order, "ordered_track_ids": ids})
    assert res.status_code == 200
    created = res.json()
    assert created["title"] == "Night (νέα σειρά)" and created["notes"] == "keep" and created["id"] != 1
    tracks = client.get(f"/api/sets/{created['id']}").json()["tracks"]
    assert [t["track"]["id"] for t in tracks] == ids
    assert [t["note"] for t in tracks] == ["n0", "n3", "n1", "n2", "n4", "n5"]
    assert [t["track"]["id"] for t in client.get("/api/sets/1").json()["tracks"]] == [1, 2, 3, 4, 5, 6]
    from app.db import get_engine
    with Session(get_engine()) as s:
        entry = s.exec(select(AuditLog).where(AuditLog.action == "set.reorder_copy")).one()
        assert json.loads(entry.before_json) == {"set_id": 1}


def test_save_route_refuses_a_changed_set(client):
    seed_set(client)
    bad = [
        {"ordered_positions": [0, 10, 20, 30, 40], "ordered_track_ids": [1, 2, 3, 4, 5]},
        {"ordered_positions": [0, 10, 20, 30, 40, 50], "ordered_track_ids": [2, 1, 3, 4, 5, 6]},
        {"ordered_positions": [0, 0, 20, 30, 40, 50], "ordered_track_ids": [1, 1, 3, 4, 5, 6]},
    ]
    for body in bad:
        assert client.post("/api/sets/1/order-proposal/save", json=body).status_code == 409
    assert client.post("/api/sets/9/order-proposal/save", json=bad[0]).status_code == 404
    from app.db import get_engine
    with Session(get_engine()) as s:
        assert len(s.exec(select(DJSet)).all()) == 1


def test_a_track_twice_in_a_set_keeps_both_rows(client):
    """Rows are named by position, so a repeated track keeps both rows and each its own note."""
    seed_set(client)
    from app.db import get_engine
    with Session(get_engine()) as s:
        s.add(SetTrack(set_id=1, position=60, track_id=1, note="again"))
        s.commit()
    body = client.get("/api/sets/1/order-proposal", params={"keep_ends": "false", "free": "true"}).json()
    assert sorted(body["order"]) == list(range(7))
    rows = [body["rows"][i] for i in body["order"]]
    saved = client.post("/api/sets/1/order-proposal/save", json={
        "ordered_positions": [r["position"] for r in rows], "ordered_track_ids": [r["track_id"] for r in rows],
    }).json()
    tracks = client.get(f"/api/sets/{saved['id']}").json()["tracks"]
    assert sorted(t["note"] for t in tracks) == sorted(["n0", "n1", "n2", "n3", "n4", "n5", "again"])
