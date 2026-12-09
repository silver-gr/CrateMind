"""«Παρόμοιος ήχος»: the sound vector (services/sound_features.py), the comparison (sound_similarity.py), the
analysis phase that fills track_sounds and the read-only route. Audio is made here (NumPy), never read from disk
in the feature tests; the phase's per-file read is stubbed."""
from __future__ import annotations

import re
from pathlib import Path

import numpy as np
import pytest
from sqlmodel import Session

from app.models import DuplicateGroup, DuplicateGroupTrack, Track, TrackSound
from app.services import audio_analysis as aa
from app.services import sound_features as sf
from app.services import sound_similarity as ss

SR = sf.SAMPLE_RATE


def _beat_track(bpm: float, seconds: float = 20.0, *, offbeat_bass: bool, hats: bool, shift: float = 0.0, seed: int = 0):
    """A kick on every beat, a bass note on the offbeat or on every sixteenth after the kick, optional hats."""
    rng = np.random.default_rng(seed)
    n = int(seconds * SR)
    t = np.arange(n) / SR
    out = 0.01 * rng.standard_normal(n)
    beat = 60.0 / bpm
    for k in range(int(seconds / beat)):
        start = shift + k * beat
        i = int(start * SR)
        seg = np.arange(min(int(0.12 * SR), n - i)) / SR
        if seg.size:
            out[i:i + seg.size] += 0.9 * np.sin(2 * np.pi * 55 * seg) * np.exp(-seg * 30)
        notes = (0.5,) if offbeat_bass else (0.25, 0.5, 0.75)
        for frac in notes:
            j = int((start + frac * beat) * SR)
            seg = np.arange(min(int(0.08 * SR), max(n - j, 0))) / SR
            if seg.size:
                out[j:j + seg.size] += 0.5 * np.sin(2 * np.pi * 90 * seg) * np.exp(-seg * 40)
        if hats:
            j = int((start + 0.5 * beat) * SR)
            seg = min(int(0.02 * SR), max(n - j, 0))
            out[j:j + seg] += 0.3 * rng.standard_normal(seg)
    return (out + 0.05 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)


def test_excerpts_stay_away_from_the_ends():
    assert sf.excerpt_starts(None) == [(60.0, sf.EXCERPT_SECONDS)]
    assert sf.excerpt_starts(30.0) == [(0.0, 30.0)]
    starts = sf.excerpt_starts(400.0)
    assert [s for s, _ in starts] == [105.0, 185.0, 265.0] and all(n == sf.EXCERPT_SECONDS for _, n in starts)
    assert all(0 <= s and s + n <= 60.0 for s, n in sf.excerpt_starts(60.0))


def test_vector_layout_and_bytes():
    audio = _beat_track(145, offbeat_bass=False, hats=True)
    vec = sf.track_vector([audio, audio[: SR * 5]], 145.0)  # the 5-second excerpt is too short and left out
    assert vec.dtype == np.float32 and vec.size == sf.DIM == sum(n for _, n in sf.LAYOUT)
    sl = sf.block_slices()
    assert vec[sl["groove_known"]][0] == 1.0
    low = vec[sl["groove"]][: sf.GROOVE_BINS]
    assert int(np.argmax(low)) == 0                           # turned so the kick is bin 0
    assert np.allclose(sf.from_bytes(sf.to_bytes(vec)), vec)
    assert sf.from_bytes(sf.to_bytes(vec)[:-4]) is None and sf.from_bytes(b"") is None
    without = sf.track_vector([audio], None)
    assert without[sl["groove_known"]][0] == 0.0 and not without[sl["groove"]].any()
    with pytest.raises(ValueError):
        sf.track_vector([np.zeros(SR * 20, dtype=np.float32)], 145.0)   # silence: nothing to measure


def test_groove_follows_the_pattern_not_the_phase():
    sl = sf.block_slices()["groove"]
    rolling = sf.track_vector([_beat_track(145, offbeat_bass=False, hats=False)], 145.0)[sl]
    shifted = sf.track_vector([_beat_track(145, offbeat_bass=False, hats=False, shift=0.13, seed=1)], 145.0)[sl]
    offbeat = sf.track_vector([_beat_track(145, offbeat_bass=True, hats=False, seed=2)], 145.0)[sl]
    low = slice(0, sf.GROOVE_BINS)  # the kick-and-bass band; the made-up audio has little above it
    near = np.corrcoef(rolling[low], shifted[low])[0, 1]
    far = np.corrcoef(rolling[low], offbeat[low])[0, 1]
    assert near > 0.9 and near > far + 0.3
    assert np.corrcoef(rolling, shifted)[0, 1] > np.corrcoef(rolling, offbeat)[0, 1] + 0.3


def _vec(timbre: float, groove: float | None) -> bytes:
    rng = np.random.default_rng(abs(int(timbre * 1000)) + 7)
    v = np.zeros(sf.DIM, dtype=np.float32)
    sl = sf.block_slices()
    v[: sl["groove"].start] = timbre + 0.01 * rng.standard_normal(sl["groove"].start)
    v[: sl["groove"].start:2] *= -1
    if groove is not None:
        v[sl["groove"]] = np.sin(np.arange(sl["groove"].stop - sl["groove"].start) * groove)
        v[sl["groove_known"]] = 1.0
    return sf.to_bytes(v)


def _library(session: Session, specs: list[tuple[str, float, float | None]], **track_fields) -> dict[str, int]:
    ids = {}
    for name, timbre, groove in specs:
        track = Track(absolute_path=f"/x/{name}.mp3", file_name=f"{name}.mp3", title=name, duration=300.0,
                      **track_fields.get(name, {}))
        session.add(track)
        session.commit()
        ids[name] = track.id
        session.add(TrackSound(track_id=track.id, method=sf.METHOD, vector=_vec(timbre, groove)))
    session.commit()
    return ids


def test_neighbours_order_and_exclusions(db):
    ids = _library(db, [("seed", 1.0, 0.3), ("twin", 1.01, 0.3), ("close", 1.1, 0.5), ("far", -2.0, 2.0),
                        ("gone", 1.0, 0.3), ("copy", 1.0, 0.31), ("nogroove", 1.02, None)],
                   gone={"missing": True})
    stale = Track(absolute_path="/x/stale.mp3", file_name="stale.mp3")
    db.add(stale)
    db.commit()
    db.add(TrackSound(track_id=stale.id, method="sound-v0", vector=_vec(1.0, 0.3)))  # older method: never read
    group = DuplicateGroup(reason="test", status="open")
    db.add(group)
    db.commit()
    db.add(DuplicateGroupTrack(group_id=group.id, track_id=ids["twin"], role="master"))
    db.add(DuplicateGroupTrack(group_id=group.id, track_id=ids["copy"], role="duplicate"))
    db.commit()
    near = ss.neighbours(db, ids["seed"], limit=10)
    names = {v: k for k, v in ids.items()}
    order = [names[n["track_id"]] for n in near]
    assert "seed" not in order and "gone" not in order and stale.id not in {n["track_id"] for n in near}
    assert len({"twin", "copy"} & set(order)) == 1                     # one copy per open duplicate group
    assert order.index("far") == len(order) - 1
    assert all(a["similarity"] >= b["similarity"] for a, b in zip(near, near[1:]))
    row = next(n for n in near if names[n["track_id"]] == "nogroove")
    assert row["groove"] is None and 0 <= row["timbre"] <= 100
    assert near[0]["percentile"] >= near[-1]["percentile"]
    assert ss.neighbours(db, ids["seed"], limit=1, exclude={ids["twin"], ids["copy"]})[0]["track_id"] != ids["twin"]


def test_no_vector_no_list(db):
    ids = _library(db, [("a", 1.0, 0.3), ("b", 1.1, 0.3)])
    plain = Track(absolute_path="/x/plain.mp3", file_name="plain.mp3")
    db.add(plain)
    db.commit()
    assert ss.neighbours(db, plain.id) is None
    db.add(TrackSound(track_id=plain.id, method=sf.METHOD, vector=None))   # measured, nothing to compare
    db.commit()
    assert ss.neighbours(db, plain.id) is None
    assert [n["track_id"] for n in ss.neighbours(db, ids["a"])] == [ids["b"]]


def test_similar_route(client):
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        ids = _library(session, [("seed", 1.0, 0.3), ("twin", 1.01, 0.3), ("far", -2.0, 2.0)])
        plain = Track(absolute_path="/x/plain.mp3", file_name="plain.mp3")
        session.add(plain)
        session.commit()
    body = client.get(f"/api/tracks/{ids['seed']}/similar?limit=5").json()
    assert body["measured"] is True and body["library_measured"] == 3
    assert [i["track_id"] for i in body["items"]] == [ids["twin"], ids["far"]]
    assert {"title", "artist", "bpm", "key", "style", "personal_status", "percentile", "timbre", "groove"} <= set(body["items"][0])
    assert client.get(f"/api/tracks/{plain.id}/similar").json() == {
        "track_id": plain.id, "measured": False, "library_measured": 3, "items": []}
    assert client.get("/api/tracks/999999/similar").status_code == 404
    assert client.get(f"/api/tracks/{ids['seed']}/similar?limit=0").status_code == 422


@pytest.fixture
def measured(monkeypatch):
    calls = []

    def fake(path, duration, bpm):
        calls.append(path)
        if "broken" in path:
            raise RuntimeError("ffmpeg exited 1")
        return None if "silent" in path else np.ones(sf.DIM, dtype=np.float32)

    monkeypatch.setattr(aa, "sound_vector_for", fake)
    monkeypatch.setattr(aa, "_grid_targets", lambda *a, **k: [])
    monkeypatch.setattr(aa, "_loudness_targets", lambda *a, **k: [])
    monkeypatch.setattr(aa, "analyze_file", lambda path, **_: pytest.fail("first pass ran"))
    return calls


def test_phase_measures_each_track_once(db, measured):
    from datetime import UTC, datetime

    from sqlmodel import select

    rows = [Track(absolute_path=p, analyzed_at=datetime.now(UTC)) for p in ("/loud.wav", "/silent.wav", "/broken.wav")]
    gone = Track(absolute_path="/gone.wav", missing=True, analyzed_at=datetime.now(UTC))
    old = Track(absolute_path="/old.wav", analyzed_at=datetime.now(UTC))
    for row in (*rows, gone, old):
        db.add(row)
    db.commit()
    db.add(TrackSound(track_id=old.id, method="sound-v0", vector=b"\0" * 8))
    db.commit()
    result = aa.analyze_all(db, only_unprocessed=True, local_only=True)
    assert sorted(measured) == ["/broken.wav", "/loud.wav", "/old.wav", "/silent.wav"]
    assert (result["sounds"], result["sounds_failed"]) == (3, 1)
    stored = {r.track_id: r for r in db.exec(select(TrackSound)).all()}
    assert stored[rows[0].id].vector == sf.to_bytes(np.ones(sf.DIM)) and stored[rows[1].id].vector is None
    assert rows[2].id not in stored and gone.id not in stored                 # tried again next run; never a missing one
    assert stored[old.id].method == sf.METHOD
    measured.clear()
    aa.analyze_all(db, only_unprocessed=True, local_only=True)
    assert measured == ["/broken.wav"]
    assert aa._sound_targets(db, force=True, track_ids=[rows[0].id], limit=None) == [rows[0].id]


def test_worker_note_names_the_sounds():
    from app.jobs.worker import _grid_note

    assert _grid_note({"loudness": 2, "sounds": 5, "sounds_failed": 1}) == ", loudness 2, sounds 5, phase failures 1"


def test_frontend_twin_of_the_alike_share():
    ts = (Path(__file__).resolve().parents[2] / "frontend/src/lib/similarSound.ts").read_text(encoding="utf-8")
    assert float(re.search(r"export const ALIKE_PERCENTILE = ([\d.]+);", ts).group(1)) == ss.ALIKE_PERCENTILE


def test_the_recommender_term_acts_only_in_a_bridge_and_on_tracks_with_a_sound(db, monkeypatch):
    from app.services import recommender

    names = ("a", "b", "twin", "far", "mid")
    ids = _library(db, [("a", 1.0, 0.3), ("b", 1.02, 0.3), ("twin", 1.01, 0.3), ("far", -2.0, 2.0), ("mid", 0.2, 1.0)],
                   **{name: {"bpm": 145.0, "key_text": "8A"} for name in names})
    plain = Track(absolute_path="/x/plain.mp3", file_name="plain.mp3", bpm=145.0, key_text="8A")
    db.add(plain)
    db.commit()

    def ranked(bridge=True):
        ctx = recommender.build_context(db, db.get(Track, ids["a"]), db.get(Track, ids["b"]) if bridge else None,
                                        recent_days=None)
        return {r["track_id"]: r for r in recommender.recommend(db, ctx, limit=50)}

    assert recommender.SOUND_WEIGHT > 0
    on, next_on = ranked(), ranked(bridge=False)
    monkeypatch.setattr(recommender, "SOUND_WEIGHT", 0.0)
    off, next_off = ranked(), ranked(bridge=False)
    assert next_on == next_off                                                       # a next-track request: no term
    assert on[plain.id]["score"] == off[plain.id]["score"]                           # no vector: no term
    assert on[ids["twin"]]["score"] > off[ids["twin"]]["score"] and on[ids["far"]]["score"] < off[ids["far"]]["score"]
    assert all(on[t]["match"] == off[t]["match"] for t in off)                        # rank only, never the match
    assert not any("sound" in reason for r in off.values() for reason in r["reasons"])

    monkeypatch.setattr(recommender, "SOUND_WEIGHT", 0.75)
    db.exec(TrackSound.__table__.delete().where(TrackSound.track_id == ids["b"]))      # B without a vector
    db.commit()
    assert {t: r["score"] for t, r in ranked().items()} == {t: r["score"] for t, r in off.items()}
