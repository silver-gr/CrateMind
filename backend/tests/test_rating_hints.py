"""«Προτάσεις από τον ήχο» (services/rating_hints.py): a suggested band from the nearest rated tracks, read-only.
Vectors and ratings are made here by hand; no audio is read."""
from __future__ import annotations

import numpy as np
from sqlmodel import Session, func, select

from app.models import AuditLog, Track, TrackDJProfile, TrackSound
from app.services import rating_hints as rh
from app.services import sound_features as sf
from app.services import sound_similarity as ss


def _vec(rng, centre: float) -> bytes:
    """A made-up sound vector around `centre` (every dimension), with a little noise."""
    vec = (centre + 0.05 * rng.standard_normal(sf.DIM)).astype("<f4")
    vec[sf.block_slices()["groove_known"]] = 1.0
    return vec.tobytes()


def _space(groups):
    """groups: [(count, centre)] -> a Space with ids 1..n, in order."""
    rng = np.random.default_rng(1)
    rows, n = [], 0
    for count, centre in groups:
        for _ in range(count):
            n += 1
            rows.append((n, _vec(rng, centre)))
    return ss.build_space(rows)


def test_the_nearest_rated_tracks_decide():
    sp = _space([(15, -1.0), (15, 1.0), (1, 0.95)])      # ids 1-15 dark side, 16-30 the other, 31 the seed
    pts = rh.build_points(sp, {i: 145.0 for i in range(1, 32)}, {})
    rated = {i: 1 for i in range(1, 16)} | {i: 4 for i in range(16, 31)}
    got = rh.suggest(pts, 31, rated, 5)
    assert got["band"] == 4 and 0.5 < got["confidence"] <= 1.0   # whitened components: the noise votes a little too
    # A rated track never votes for itself: rated 2 among band-4 tracks only, its own vote (distance 0) would show.
    alone = {i: 4 for i in range(1, 31)} | {3: 2}
    assert rh.suggest(pts, 3, alone, 5) == {"band": 4, "confidence": 1.0}
    assert rh.suggest(pts, 999, rated, 5) is None             # no vector
    few = {i: rated[i] for i in list(rated)[: rh.MIN_RATED - 1]}
    assert rh.suggest(pts, 31, few, 5) is None                # too little to learn from


def test_the_artists_own_ratings_count_first():
    # The seed sounds a little nearer the band-4 tracks, but its artist's rated tracks are band 2.
    sp = _space([(12, -1.0), (12, 1.0), (1, 0.3), (6, -0.5)])
    artists = {25: "act:a"} | {i: "act:a" for i in range(26, 32)}
    pts = rh.build_points(sp, {i: 145.0 for i in range(1, 32)}, artists)
    rated = {i: 1 for i in range(1, 13)} | {i: 4 for i in range(13, 25)} | {i: 2 for i in range(26, 32)}
    assert rh.suggest(pts, 25, rated, 5)["band"] == 2
    pts_no_artist = rh.build_points(sp, {i: 145.0 for i in range(1, 32)}, {})
    assert rh.suggest(pts_no_artist, 25, rated, 5)["band"] == 4


def test_bpm_counts_beside_the_sound():
    sp = _space([(30, 0.0), (1, 0.0)])                        # every vector alike: only the BPM tells them apart
    bpms = {i: (140.0 if i <= 15 else 180.0) for i in range(1, 31)} | {31: 182.0}
    pts = rh.build_points(sp, bpms, {})
    rated = {i: 1 for i in range(1, 16)} | {i: 5 for i in range(16, 31)}
    assert rh.suggest(pts, 31, rated, 5)["band"] == 5
    unknown = rh.build_points(sp, {i: bpms[i] for i in range(1, 31)}, {})   # the seed's BPM unknown: the mean
    assert unknown.x[unknown.row[31], 0] == 0.0


def test_only_the_measured_kinds_are_on():
    # The evaluation of 2026-12-09: only «Σκοτεινότητα» beat every baseline by a clear margin.
    assert {k for k, cfg in rh.KINDS.items() if cfg["on"]} == {"darkness"}
    assert all(cfg["why"] for cfg in rh.KINDS.values())


def _library(session: Session, n_rated: int = 24):
    rng = np.random.default_rng(2)
    ids = []
    for i in range(n_rated + 2):
        track = Track(absolute_path=f"/x/{i}.wav", file_name=f"{i}.wav", bpm=145.0 + (i % 3))
        session.add(track)
        session.commit()
        ids.append(track.id)
        dark = i < n_rated // 2
        session.add(TrackSound(track_id=track.id, method=sf.METHOD, vector=_vec(rng, -1.0 if dark else 1.0)))
        if i < n_rated:
            session.add(TrackDJProfile(track_id=track.id, darkness=2 if dark else 8, energy=8))
    session.commit()
    return ids


def test_rating_hints_route_reads_only(client):
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        ids = _library(session)
        unrated, half = ids[-1], ids[-2]
        session.add(TrackDJProfile(track_id=half, energy=6))     # a profile row without darkness still gets one
        session.commit()
        before = (session.exec(select(func.count()).select_from(AuditLog)).one(),
                  [(p.track_id, p.darkness, p.energy, p.melody, p.updated_at) for p in session.exec(select(TrackDJProfile)).all()])
    body = client.get(f"/api/tracks/{unrated}/rating-hints").json()
    assert body["track_id"] == unrated and body["kinds"] == ["darkness"]
    assert set(body["hints"]) == {"darkness"}                    # energy and melody are off: never sent
    assert body["hints"]["darkness"]["band"] == 4 and 0 < body["hints"]["darkness"]["confidence"] <= 1
    assert set(client.get(f"/api/tracks/{half}/rating-hints").json()["hints"]) == {"darkness"}
    assert client.get(f"/api/tracks/{ids[0]}/rating-hints").json()["hints"] == {}   # already rated: nothing
    assert client.get("/api/tracks/999999/rating-hints").status_code == 404
    with Session(get_engine()) as session:                       # nothing was written
        after = (session.exec(select(func.count()).select_from(AuditLog)).one(),
                 [(p.track_id, p.darkness, p.energy, p.melody, p.updated_at) for p in session.exec(select(TrackDJProfile)).all()])
    assert after == before


def test_a_track_without_a_vector_or_a_small_library_gets_none(client):
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        ids = _library(session, n_rated=rh.MIN_RATED - 2)
        plain = Track(absolute_path="/x/plain.wav", file_name="plain.wav")
        session.add(plain)
        session.commit()
    assert client.get(f"/api/tracks/{ids[-1]}/rating-hints").json()["hints"] == {}   # too few ratings
    assert client.get(f"/api/tracks/{plain.id}/rating-hints").json()["hints"] == {}  # no vector


def test_a_placeholder_credit_is_no_one_artist(db):
    # Twenty «Unknown Artist» tracks rated band 1 must not pull a seed of that credit towards them.
    rng = np.random.default_rng(4)
    ids = []
    for i in range(41):
        track = Track(absolute_path=f"/x/{i}.wav", file_name=f"{i}.wav", bpm=145.0,
                      artist_normalized="unknown artist" if i < 20 or i == 40 else f"act{i}")
        db.add(track)
        db.commit()
        ids.append(track.id)
        db.add(TrackSound(track_id=track.id, method=sf.METHOD, vector=_vec(rng, -1.0 if i < 20 else 1.0)))
        if i < 40:
            db.add(TrackDJProfile(track_id=track.id, darkness=2 if i < 20 else 8))
    db.commit()
    pts = rh._load(db)
    assert pts.artist[pts.row[ids[40]]] == ""
    assert rh.hints_for(db, ids[40])["darkness"]["band"] == 4
