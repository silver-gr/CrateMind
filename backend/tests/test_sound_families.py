"""«Οικογένειες ήχου»: the clustering (services/sound_families.py), the analysis step that stores it on track_sounds,
the `family:` search token and the read-only route. Vectors are made here (NumPy), never measured from audio."""
from __future__ import annotations

import re
from pathlib import Path

import numpy as np
from sqlmodel import Session, select

from app.models import Track, TrackDJProfile, TrackSound
from app.services import audio_analysis as aa
from app.services import sound_families as fam
from app.services import sound_features as sf
from app.services import sound_similarity as ss

ROOT = Path(__file__).resolve().parents[2]


def _blobs(groups: int, per: int, dims: int = 24, seed: int = 3, spread: float = 0.15) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    centres = rng.standard_normal((groups, dims))
    truth = np.repeat(np.arange(groups), per)
    x = centres[truth] + spread * rng.standard_normal((groups * per, dims))
    return x / np.linalg.norm(x, axis=1, keepdims=True), truth


def _same_partition(a: np.ndarray, b: np.ndarray) -> bool:
    pairs = set(zip(a.tolist(), b.tolist()))
    return len(pairs) == len(set(a.tolist())) == len(set(b.tolist()))


def test_kmeans_is_fixed_by_its_seed_and_finds_clear_groups():
    x, truth = _blobs(6, 30)
    a, ca = fam.kmeans(x, 6)
    b, cb = fam.kmeans(x, 6)
    assert np.array_equal(a, b) and np.allclose(ca, cb)
    assert _same_partition(a, truth)
    assert np.allclose(np.linalg.norm(ca, axis=1), 1.0)
    # the row order is part of the input: the same rows shuffled give the same partition
    order = np.random.default_rng(1).permutation(len(x))
    c, _ = fam.kmeans(x[order], 6)
    assert _same_partition(c, a[order])


def test_choose_keeps_k_modest_and_prefers_the_smallest_near_the_best():
    assert fam.k_candidates(40) == []                         # too few tracks: no families
    assert fam.k_candidates(60) == [2]
    assert fam.k_candidates(400) == [12, 14, 16]
    assert fam.k_candidates(5000) == list(range(12, 31, 2))
    x, truth = _blobs(14, 30, spread=0.05)
    labels, scored = fam.choose(x)
    assert [k for k, _ in scored] == fam.k_candidates(len(x))
    best = max(s for _, s in scored)
    chosen = int(labels.max()) + 1
    assert chosen == min(k for k, s in scored if s >= best - fam.K_TOLERANCE)
    assert chosen == 14 and _same_partition(labels, truth)
    again, _ = fam.choose(x)
    assert np.array_equal(labels, again)


def test_an_empty_family_takes_a_row_and_never_the_last_of_another():
    a, b = np.eye(4)[0], np.eye(4)[1]
    x = np.vstack([np.tile(a, (50, 1)), np.tile(b, (10, 1))])   # two sounds only, four families asked
    labels, centres = fam.kmeans(x, 4)
    assert sorted(np.bincount(labels, minlength=4).tolist())[0] >= 1
    assert np.allclose(np.linalg.norm(centres, axis=1), 1.0)
    assert np.array_equal(labels, fam.kmeans(x, 4)[0])
    assert fam.silhouette(x, np.zeros(60, dtype=int), np.arange(60)) == 0.0     # one family: no silhouette


def test_the_tolerance_keeps_a_smaller_k_near_the_best(monkeypatch):
    x, _ = _blobs(4, 100)
    scores = {12: 0.49, 14: 0.50, 16: 0.40}
    monkeypatch.setattr(fam, "kmeans", lambda x, k, seed=fam.SEED: (np.arange(len(x)) % k, None))
    monkeypatch.setattr(fam, "silhouette", lambda x, labels, sample: scores[int(labels.max()) + 1])
    labels, scored = fam.choose(x)
    assert [k for k, _ in scored] == [12, 14, 16] and int(labels.max()) + 1 == 12
    monkeypatch.setattr(fam, "K_TOLERANCE", 0.0)
    assert int(fam.choose(x)[0].max()) + 1 == 14
    asked = []
    labels, scored = fam.choose(x, stop=lambda: asked.append(1) or len(asked) > 1)
    assert labels is None and len(scored) == 1


def test_silhouette_is_high_for_clear_groups_and_low_for_noise():
    x, truth = _blobs(4, 25, spread=0.05)
    sample = np.arange(len(x))
    assert fam.silhouette(x, truth, sample) > 0.8
    noise = np.random.default_rng(5).standard_normal((100, 24))
    noise /= np.linalg.norm(noise, axis=1, keepdims=True)
    assert fam.silhouette(noise, np.arange(100) % 4, np.arange(100)) < 0.1


def test_the_tempo_column_is_a_z_scored_log_bpm_with_zero_for_none():
    col = fam.tempo_part(np.array([140.0, 180.0, np.nan, 0.0]))[:, 0] / np.sqrt(fam.TEMPO_WEIGHT)
    assert col[2] == 0.0 and col[3] == 0.0
    assert np.isclose(col[0], -col[1]) and np.isclose(abs(col[0]), 1.0)
    assert not fam.tempo_part(np.array([np.nan, 150.0])).any()   # one BPM is no spread: zero


def test_the_tempo_splits_sounds_that_are_alike():
    rng = np.random.default_rng(2)
    width = sf.block_slices()["groove_known"].start
    centre = rng.standard_normal(width)
    rows = []
    for i in range(80):
        v = np.zeros(sf.DIM, dtype=np.float32)
        v[:width] = centre + 0.05 * rng.standard_normal(width)
        v[sf.block_slices()["groove_known"]] = 1.0
        rows.append((i + 1, sf.to_bytes(v)))
    sp = ss.build_space(rows)
    bpms = np.array([140.0] * 40 + [180.0] * 40)
    labels, _ = fam.kmeans(fam.unit_rows(sp, bpms), 2)
    assert _same_partition(labels, (bpms > 160).astype(int))


def test_renumber_keeps_the_old_numbers_by_overlap():
    old = np.array([3, 3, 3, 7, 7, 7, 0, 0])
    labels = np.array([1, 1, 1, 0, 0, 2, 2, 2])
    assert fam.renumber(labels, old).tolist() == [3, 3, 3, 7, 7, 1, 1, 1]   # a new cluster takes the smallest free id
    assert fam.renumber(np.array([0, 1, 1]), np.zeros(3, dtype=int)).tolist() == [1, 2, 2]
    # an old family split in two: the larger part keeps its number
    assert fam.renumber(np.array([0, 0, 1, 1, 1]), np.array([5, 5, 5, 5, 5])).tolist() == [1, 1, 5, 5, 5]


def _vector(centre: np.ndarray, rng: np.random.Generator, groove: bool = True) -> bytes:
    v = np.zeros(sf.DIM, dtype=np.float32)
    sl = sf.block_slices()
    v[: sl["groove_known"].start] = centre + 0.05 * rng.standard_normal(sl["groove_known"].start)
    if groove:
        v[sl["groove_known"]] = 1.0
    else:
        v[sl["groove"]] = 0.0
        v[sl["depth"]] = 0.0
    return sf.to_bytes(v)


def _library(session: Session, groups: int = 3, per: int = 30, seed: int = 11) -> dict[int, list[int]]:
    """`groups` sounds of `per` tracks each; group g's tracks have BPM 140 + 10 g and the artist «Artist g»."""
    rng = np.random.default_rng(seed)
    width = sf.block_slices()["groove_known"].start
    centres = 3.0 * rng.standard_normal((groups, width))
    out: dict[int, list[int]] = {}
    for g in range(groups):
        for i in range(per):
            track = Track(absolute_path=f"/x/g{g}-{i}.mp3", file_name=f"g{g}-{i}.mp3", title=f"T{g}-{i}",
                          artist=f"Artist {g}", artist_normalized=f"artist {g}", bpm=140.0 + 10 * g, duration=300.0)
            session.add(track)
            session.commit()
            out.setdefault(g, []).append(track.id)
            session.add(TrackSound(track_id=track.id, method=sf.METHOD, vector=_vector(centres[g], rng), bpm=140.0 + 10 * g))
            if g == 0:
                session.add(TrackDJProfile(track_id=track.id, psy_substyle="hi-tech", energy=8))
    session.commit()
    return out


def _families(session: Session) -> dict[int, int | None]:
    return {r.track_id: r.family for r in session.exec(select(TrackSound)).all()}


def test_assign_stores_families_and_keeps_them_for_a_few_new_tracks(db):
    session = db
    groups = _library(db)
    assert fam.stale(db)
    result = fam.assign(db)
    assert result["families"] >= 2
    stored = _families(db)
    for ids in groups.values():                                # a sound stays in one family
        assert len({stored[t] for t in ids}) == 1
    assert len({stored[ids[0]] for ids in groups.values()}) == 3
    assert {r.family_method for r in session.exec(select(TrackSound)).all()} == {fam.METHOD}
    assert not fam.stale(db)

    # one new track that sounds like group 1: it joins that family, and nothing else moves
    rng = np.random.default_rng(99)
    like = sf.from_bytes(session.exec(select(TrackSound).where(TrackSound.track_id == groups[1][0])).one().vector)
    track = Track(absolute_path="/x/new.mp3", file_name="new.mp3", duration=300.0, bpm=150.0)
    session.add(track)
    session.commit()
    session.add(TrackSound(track_id=track.id, method=sf.METHOD, vector=_vector(like[: sf.block_slices()["groove_known"].start], rng)))
    session.commit()
    assert fam.stale(db)
    assert fam.assign(db)["families_new"] == 1
    after = _families(db)
    assert after[track.id] == stored[groups[1][0]]
    assert all(after[t] == f for t, f in stored.items())

    # a forced run clusters again and keeps the numbers
    fam.assign(session, force=True)
    assert all(_families(db)[t] == f for t, f in stored.items())

    # a forced analysis re-measures every vector first, and detect_sounds clears each row's method (not its number):
    # every row is new to the step, yet the regrouping keeps the numbers through the old ones it was handed
    # (numbers from an earlier history, so they differ from the cluster order a fresh run would number by)
    moved = {f: 10 + i for i, f in enumerate(sorted({f for f in stored.values()}, reverse=True))}
    for row in session.exec(select(TrackSound)).all():
        row.family, row.family_method = moved[row.family], None
        session.add(row)
    session.commit()
    assert fam.stale(db)
    fam.assign(session, force=True)
    assert all(_families(db)[t] == moved[f] for t, f in stored.items())
    assert {r.family_method for r in session.exec(select(TrackSound)).all()} == {fam.METHOD}


def test_force_clusters_again_and_a_stop_changes_nothing(db, monkeypatch):
    session = db
    _library(session)
    fam.assign(session)
    before = _families(session)
    calls = []
    real = fam.choose
    monkeypatch.setattr(fam, "choose", lambda x, seed=fam.SEED, stop=None: calls.append(1) or real(x, seed, stop))
    fam.assign(session)
    assert calls == []                                          # nothing new: no clustering
    fam.assign(session, force=True)
    assert calls == [1] and _families(session) == before
    for row in session.exec(select(TrackSound)).all():
        row.family = None
        session.add(row)
    session.commit()
    assert fam.assign(session, force=True, stop=lambda: True) == {"families": 0, "families_new": 0, "stopped": True}
    assert set(_families(session).values()) == {None}


def test_families_that_no_longer_fit_the_library_are_made_again(db):
    session = db
    _library(session)
    fam.assign(session)
    # one family per track: far more families than the library's size allows, so the next run clusters again
    for i, row in enumerate(session.exec(select(TrackSound).order_by(TrackSound.track_id)).all()):
        row.family = i + 1
        session.add(row)
    session.commit()
    late = Track(absolute_path="/x/late.mp3", file_name="late.mp3")
    session.add(late)
    session.commit()
    rng = np.random.default_rng(5)
    session.add(TrackSound(track_id=late.id, method=sf.METHOD,
                           vector=_vector(np.zeros(sf.block_slices()["groove_known"].start), rng)))
    session.commit()
    assert fam.assign(session)["families"] == 3


def test_a_missing_track_loses_its_family(db):
    session = db
    groups = _library(session)
    fam.assign(session)
    gone = session.get(Track, groups[0][0])
    gone.missing = True
    session.add(gone)
    session.commit()
    assert fam.stale(session)
    fam.assign(session)
    assert _families(session)[gone.id] is None
    assert not fam.stale(session)


def test_too_few_tracks_have_no_family(db):
    session = db
    _library(session, groups=2, per=10)
    assert not fam.stale(session)
    assert fam.assign(session) == {"families": 0, "families_new": 0}
    assert set(_families(session).values()) == {None}
    assert fam.summary(session)["families"] == []
    # families stored before the library fell under the minimum are stale and go
    for row in session.exec(select(TrackSound)).all():
        row.family, row.family_method = 1, fam.METHOD
        session.add(row)
    session.commit()
    assert fam.stale(session)
    assert fam.summary(session)["families"] == [] and fam.summary(session)["measured"] == 20
    fam.assign(session)
    assert set(_families(session).values()) == {None}


def test_a_new_vector_clears_the_family_and_the_analysis_step_groups_again(db, monkeypatch):
    session = db
    groups = _library(db)
    fam.assign(db)
    track_id = groups[2][0]
    track = session.get(Track, track_id)
    monkeypatch.setattr(aa, "_source_path", lambda t: t.absolute_path)
    monkeypatch.setattr(aa, "sound_vector_for", lambda path, duration, bpm: sf.from_bytes(
        session.exec(select(TrackSound).where(TrackSound.track_id == groups[2][1])).one().vector))
    aa.detect_sounds(session, [track.id])
    row = session.exec(select(TrackSound).where(TrackSound.track_id == track_id)).one()
    held = _families(db)[groups[2][1]]
    assert row.family == held and row.family_method is None      # the number stays as a hint, the family is gone
    assert fam.stale(db)
    assert aa.detect_families(db) == {"families": 3}
    session.refresh(row)
    assert row.family == _families(db)[groups[2][1]]
    assert aa.detect_families(db) == {"families": 0}      # nothing stale: the step does nothing


def test_the_step_waits_for_the_decks_and_an_error_in_its_selection_never_fails_the_run(db, monkeypatch):
    _library(db)
    waited = []
    monkeypatch.setattr(aa, "_wait_for_decks", lambda engine, job_id: waited.append(job_id))
    assert aa.detect_families(db) == {"families": 3}
    assert waited == [None]
    assert aa.detect_families(db) == {"families": 0}            # nothing stale: no wait either
    assert waited == [None]

    def broken(session):
        raise RuntimeError("database is locked")
    monkeypatch.setattr(fam, "stale", broken)
    assert aa.detect_families(db) == {"families": 0, "families_failed": 1}


def test_a_stop_while_the_decks_play_skips_the_step(db, monkeypatch):
    _library(db)
    stopped = []
    monkeypatch.setattr(aa, "_wait_for_decks", lambda engine, job_id: stopped.append(1))
    monkeypatch.setattr(aa, "stop_requested", lambda: bool(stopped))
    assert aa.detect_families(db) == {"families": 0}
    assert stopped == [1] and set(_families(db).values()) == {None}


def test_a_stop_skips_the_step(db, monkeypatch):
    session = db
    _library(db)
    monkeypatch.setattr(aa, "stop_requested", lambda: True)
    assert aa.detect_families(db) == {"families": 0}
    assert set(_families(db).values()) == {None}


def test_traits_read_the_family_mean_of_one_dimension(db):
    session = db
    groups = _library(db)
    rows = session.exec(select(TrackSound).order_by(TrackSound.track_id)).all()
    # make group 0 much brighter than the rest: its log centroid dimension high
    at = sf.block_slices()["shape"].start + 2          # the log flatness, mean over the frames
    for r in rows:
        v = sf.from_bytes(r.vector).copy()
        v[at] = 9.0 if r.track_id in groups[0] else 0.0
        r.vector = sf.to_bytes(v)
        session.add(r)
    session.commit()
    sp = ss.build_space([(r.track_id, r.vector) for r in rows])
    mask = np.isin(sp.ids, groups[0])
    assert fam.traits(sp, mask)[0] == "dense"
    assert "dense" not in fam.traits(sp, ~mask)
    assert set(fam.TRAIT_CODES) == {"dense", "clean", "deep_sub", "light_sub", "airy", "dark_top", "pumping", "steady"}


def test_route_serves_the_stored_families(client):
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        groups = _library(session)
        assert client.get("/api/sound-families").json()["families"] == []     # measured, not grouped yet
        fam.assign(session)
        stored = _families(session)
    body = client.get("/api/sound-families").json()
    assert body["method"] == fam.METHOD and body["measured"] == 90 and body["assigned"] == 90
    assert body["min_tracks"] == fam.MIN_TRACKS
    assert [f["bpm_median"] for f in body["families"]] == [140.0, 150.0, 160.0]   # slow to fast
    first = body["families"][0]
    assert sorted(first["track_ids"]) == sorted(groups[0]) and first["id"] == stored[groups[0][0]]
    assert first["count"] == 30 and first["bpm"] == [140, 140]
    assert first["substyles"] == [{"key": "hi-tech", "share": 1.0}] and first["substyle_known"] == 1.0
    assert first["energy_band"] == 4 and first["energy_rated"] == 1.0
    assert first["artists"][0] == {"name": "Artist 0", "count": 30}   # no profile: the track's own artist
    assert len(first["examples"]) == fam.EXAMPLES and {"track_id", "artist", "title", "bpm"} <= set(first["examples"][0])
    assert all(e["track_id"] in groups[0] for e in first["examples"])
    assert set(first["traits"]) <= set(fam.TRAIT_CODES)
    second = body["families"][1]
    assert second["substyles"] == [] and second["energy_band"] is None


def test_family_search_token(client):
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        groups = _library(session)
        fam.assign(session)
        number = _families(session)[groups[1][0]]
        other = _families(session)[groups[2][0]]
    ids = lambda q: sorted(t["id"] for t in client.get("/api/tracks", params={"q": q, "limit": 500}).json())  # noqa: E731
    assert ids(f"family:{number}") == sorted(groups[1])
    assert ids(f"family:{number},{other}") == sorted(groups[1] + groups[2])
    assert ids(f"-family:{number}") == sorted(groups[0] + groups[2])
    assert ids("family:x") == [] and ids(f"family:{number} bpm:140") == []
    # odd values match nothing and never fail the search
    for odd in ("family:²", "-family:²", "family:99999999999999999999", "family:-1", "family:"):
        assert client.get("/api/tracks", params={"q": odd}).status_code == 200
    assert ids("family:²") == []
    with Session(get_engine()) as session:                     # a track without a vector is outside every family
        plain = Track(absolute_path="/x/plain.mp3", file_name="plain.mp3")
        session.add(plain)
        session.commit()
        plain_id = plain.id
    assert plain_id in ids(f"-family:{number}") and plain_id not in ids(f"family:{number}")
    with Session(get_engine()) as session:                     # an older method's numbers never match
        for row in session.exec(select(TrackSound)).all():
            row.family_method = "families-v0"
            session.add(row)
        session.commit()
    assert ids(f"family:{number}") == []


def test_family_token_is_documented_in_both_languages():
    for name in ("SEARCH_SYNTAX.md", "SEARCH_SYNTAX.el.md"):
        text = (ROOT / "docs" / name).read_text(encoding="utf-8")
        assert re.search(r"(?<![\w-])family:", text), name


def test_the_job_message_names_the_families():
    from app.jobs.worker import _grid_note

    assert _grid_note({"sounds": 4, "families": 18}) == ", sounds 4, families 18"
    assert _grid_note({"families": 0, "families_failed": 1}) == ", phase failures 1"
