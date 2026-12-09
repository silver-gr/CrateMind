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
    assert {"title", "artist", "bpm", "key", "key_uncertain", "style", "personal_status", "percentile", "timbre",
            "groove"} <= set(body["items"][0])
    assert client.get(f"/api/tracks/{plain.id}/similar").json() == {
        "track_id": plain.id, "measured": False, "unmeasurable": False, "missing": False, "library_measured": 3,
        "items": []}
    with Session(get_engine()) as session:                  # measured, nothing to measure: no run changes it
        session.add(TrackSound(track_id=plain.id, method=sf.METHOD, vector=None))
        session.commit()
    assert client.get(f"/api/tracks/{plain.id}/similar").json() == {
        "track_id": plain.id, "measured": False, "unmeasurable": True, "missing": False, "library_measured": 3,
        "items": []}
    with Session(get_engine()) as session:                  # a missing file is never compared: say so, not "run it"
        session.get(Track, ids["twin"]).missing = True
        session.commit()
    gone = client.get(f"/api/tracks/{ids['twin']}/similar").json()
    assert gone["measured"] is False and gone["missing"] is True and gone["library_measured"] == 2
    assert client.get("/api/tracks/999999/similar").status_code == 404
    assert client.get(f"/api/tracks/{ids['seed']}/similar?limit=0").status_code == 422


def test_order_keeps_every_copy_in_the_drawers_order(db):
    ids = _library(db, [("seed", 1.0, 0.3), ("twin", 1.01, 0.3), ("close", 1.1, 0.5), ("far", -2.0, 2.0),
                        ("gone", 1.0, 0.3), ("copy", 1.0, 0.31), ("nogroove", 1.02, None)],
                   gone={"missing": True})
    stale = Track(absolute_path="/x/stale.mp3", file_name="stale.mp3")
    db.add(stale)
    db.commit()
    db.add(TrackSound(track_id=stale.id, method="sound-v0", vector=_vec(1.0, 0.3)))  # older method: never read
    db.commit()
    # Without duplicate groups the order starts exactly as the drawer's list.
    for k in (1, 3, 5):
        assert ss.order(ss.space(db), ids["seed"])[:k] == [n["track_id"] for n in ss.neighbours(db, ids["seed"], limit=k)]
    group = DuplicateGroup(reason="test", status="open")
    db.add(group)
    db.commit()
    db.add(DuplicateGroupTrack(group_id=group.id, track_id=ids["twin"], role="master"))
    db.add(DuplicateGroupTrack(group_id=group.id, track_id=ids["copy"], role="duplicate"))
    db.commit()
    order = ss.order(ss.space(db), ids["seed"])
    assert ids["seed"] not in order and ids["gone"] not in order and stale.id not in order
    assert ids["twin"] in order and ids["copy"] in order                   # a sort needs every row
    assert sorted(order) == sorted(ids[n] for n in ("twin", "close", "far", "copy", "nogroove"))
    assert order[-1] == ids["far"]
    plain = Track(absolute_path="/x/plain.mp3", file_name="plain.mp3")
    db.add(plain)
    db.commit()
    assert ss.order(ss.space(db), plain.id) is None
    assert ss.order(None, 1) is None


def test_similar_order_route(client):
    from sqlmodel import func, select

    from app.db import get_engine
    from app.models import AuditLog

    with Session(get_engine(), expire_on_commit=False) as session:
        ids = _library(session, [("seed", 1.0, 0.3), ("twin", 1.01, 0.3), ("far", -2.0, 2.0)])
        plain = Track(absolute_path="/x/plain.mp3", file_name="plain.mp3")
        session.add(plain)
        session.commit()

    def counts():
        with Session(get_engine()) as session:
            return [session.exec(select(func.count()).select_from(m)).one() for m in (Track, TrackSound, AuditLog)]

    before = counts()
    body = client.get(f"/api/tracks/{ids['seed']}/similar-order").json()
    assert body == {"track_id": ids["seed"], "measured": True, "unmeasurable": False, "missing": False,
                    "library_measured": 3, "ids": [ids["twin"], ids["far"]]}
    assert client.get(f"/api/tracks/{plain.id}/similar-order").json() == {
        "track_id": plain.id, "measured": False, "unmeasurable": False, "missing": False, "library_measured": 3,
        "ids": []}
    assert client.get("/api/tracks/999999/similar-order").status_code == 404
    assert counts() == before                               # read-only
    with Session(get_engine()) as session:                  # measured, nothing to measure
        session.add(TrackSound(track_id=plain.id, method=sf.METHOD, vector=None))
        session.commit()
    assert client.get(f"/api/tracks/{plain.id}/similar-order").json()["unmeasurable"] is True
    with Session(get_engine()) as session:                  # a missing seed is never compared
        session.get(Track, ids["seed"]).missing = True
        session.commit()
    gone = client.get(f"/api/tracks/{ids['seed']}/similar-order").json()
    assert gone["measured"] is False and gone["missing"] is True and gone["ids"] == []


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
    monkeypatch.setattr(aa, "_quality_targets", lambda *a, **k: [])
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

    # Enough candidates in between for a deviation of 1.5 to be reachable (with three, the most is sqrt(2)).
    fillers = [(f"mid{n}", 0.1 + 0.05 * n, 1.0 + 0.1 * n) for n in range(8)]
    specs = [("a", 1.0, 0.3), ("b", 1.02, 0.3), ("twin", 1.01, 0.3), ("far", -2.0, 2.0), *fillers]
    ids = _library(db, specs, **{name: {"bpm": 145.0, "key_text": "8A"} for name, _, _ in specs})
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
    assert "+ similar sound" in on[ids["twin"]]["reasons"] and "- different sound" in on[ids["far"]]["reasons"]

    monkeypatch.setattr(recommender, "SOUND_WEIGHT", 0.75)
    db.exec(TrackSound.__table__.delete().where(TrackSound.track_id == ids["b"]))      # B without a vector
    db.commit()
    assert {t: r["score"] for t, r in ranked().items()} == {t: r["score"] for t, r in off.items()}


def test_a_vector_that_is_not_finite_is_never_read(db):
    """One NaN row would turn every distance into NaN: a 500 on the route and a free bonus in every bridge."""
    bad = np.frombuffer(_vec(1.0, 0.3), dtype="<f4").copy()
    bad[3] = np.nan
    assert sf.from_bytes(sf.to_bytes(bad)) is None
    bad[3] = np.inf
    assert sf.from_bytes(sf.to_bytes(bad)) is None
    ids = _library(db, [("seed", 1.0, 0.3), ("twin", 1.01, 0.3), ("far", -2.0, 2.0)])
    broken = Track(absolute_path="/x/broken.mp3", file_name="broken.mp3")
    db.add(broken)
    db.commit()
    db.add(TrackSound(track_id=broken.id, method=sf.METHOD, vector=sf.to_bytes(bad)))
    db.commit()
    near = ss.neighbours(db, ids["seed"])
    assert [n["track_id"] for n in near] == [ids["twin"], ids["far"]]
    assert all(np.isfinite(n["similarity"]) and np.isfinite(n["percentile"]) for n in near)
    assert ss.neighbours(db, broken.id) is None


def test_a_track_without_a_groove_is_ranked_on_the_same_scale():
    """A track without a BPM counts as the library's average groove beside a seed that has one, never as timbre alone:
    a timbre-only cosine runs higher, which put the one such track of the owner's library into 329 of 4,364 lists."""
    sp = ss.Space(
        ids=np.array([1, 2, 3]),
        timbre=np.array([[1.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.9, 0.3, 0.0]]),
        groove=np.array([[1.0, 0.0], [0.0, 0.0], [0.8, 0.2]]),
        known=np.array([True, False, True]),
        row={1: 0, 2: 1, 3: 2},
    )
    whole, timbre, groove = ss.similarities(sp, 1)
    assert whole[1] == pytest.approx(1 / np.sqrt(2))          # the seed's full vector against [timbre, 0]
    assert whole[2] > whole[1]                                  # the groove that agrees wins over no groove at all
    assert timbre[1] == pytest.approx(1.0) and np.isnan(groove[1])
    whole, _, groove = ss.similarities(sp, 2)                   # a seed without a groove: timbre alone, every row
    assert whole[2] == pytest.approx(0.9 / np.sqrt(0.9))
    assert np.isnan(groove).sum() == 3


def test_the_analysis_rate_is_the_rate_the_features_assume():
    """decode_audio resamples to audio_analysis.SAMPLE_RATE; the frame rate, band edges and groove fold assume
    sound_features.SAMPLE_RATE."""
    assert sf.SAMPLE_RATE == aa.SAMPLE_RATE


def test_the_shares_are_floored_never_rounded_up():
    assert ss._floor1(97.96) == 97.9 and ss._floor1(89.96) == 89.9 and ss._floor1(100.0) == 100.0
    assert np.isnan(ss._floor1(float("nan")))


def test_a_session_on_another_database_never_takes_the_kept_space(db, monkeypatch):
    from app.services import canonical_library, library_stamp

    ids = _library(db, [("a", 1.0, 0.3), ("b", 1.1, 0.3)])
    monkeypatch.setattr(library_stamp, "library_stamp", lambda: ("same",))
    other = ss.build_space([(999, _vec(1.0, 0.3)), (998, _vec(2.0, 0.3))])
    monkeypatch.setattr(ss, "_cache", (("same",), other))
    monkeypatch.setattr(canonical_library, "catalog_session_matches", lambda session: False)
    assert sorted(ss.space(db).row) == sorted(ids.values())           # read from this session's database
    monkeypatch.setattr(canonical_library, "catalog_session_matches", lambda session: True)
    assert ss.space(db) is other                                        # the watched database: the kept space


def _decoder(monkeypatch, answers):
    """decode_audio stubbed: `answers` maps a start to audio or to an exception; every call is recorded."""
    calls = []

    def decode(path, *, start=0, seconds=0, lead_in=0):
        calls.append((start, seconds))
        answer = answers.get(start, answers.get("else"))
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(aa, "decode_audio", decode)
    return calls


def test_a_track_of_unknown_or_wrong_length_is_read_from_its_start(monkeypatch):
    audio = _beat_track(145, offbeat_bass=False, hats=True)
    empty = RuntimeError("decoded audio was empty")
    # No known length and a track under a minute: the read at 60 s finds nothing, the start is read once.
    calls = _decoder(monkeypatch, {60.0: empty, 0: audio})
    assert aa.sound_vector_for("/x.mp3", None, 145.0) is not None and [c[0] for c in calls] == [60.0, 0]
    # A 61-67 s track: the read at 60 s gives a few seconds, too few to measure.
    calls = _decoder(monkeypatch, {60.0: audio[: SR * 3], 0: audio})
    assert aa.sound_vector_for("/x.mp3", None, 145.0) is not None and [c[0] for c in calls] == [60.0, 0]
    # A stored length that is too long (a VBR file without its header): the excerpt past the end is left out.
    starts = [s for s, _ in sf.excerpt_starts(400.0)]
    calls = _decoder(monkeypatch, {starts[0]: audio, starts[1]: audio, starts[2]: empty})
    assert aa.sound_vector_for("/x.mp3", 400.0, 145.0) is not None and len(calls) == 3
    # Nothing to read anywhere: the error stands, so nothing is stored and the next run tries again.
    _decoder(monkeypatch, {"else": empty})
    with pytest.raises(RuntimeError):
        aa.sound_vector_for("/x.mp3", None, 145.0)
    calls = _decoder(monkeypatch, {"else": empty})
    with pytest.raises(RuntimeError):
        aa.sound_vector_for("/x.mp3", 30.0, 145.0)                # read from the start already: no second try
    assert calls == [(0.0, 30.0)]
    # A short file that decodes: measured, with nothing to measure (stored as such, never read again).
    _decoder(monkeypatch, {0.0: audio[: SR * 5]})
    assert aa.sound_vector_for("/x.mp3", 5.0, 145.0) is None


def test_samples_that_are_not_finite_leave_their_excerpt_out(monkeypatch):
    audio = _beat_track(145, offbeat_bass=False, hats=True)
    broken = audio.copy()
    broken[100] = np.nan
    starts = [s for s, _ in sf.excerpt_starts(400.0)]
    _decoder(monkeypatch, {starts[0]: broken, starts[1]: audio, starts[2]: audio})
    assert aa.sound_vector_for("/x.mp3", 400.0, 145.0) is not None
    _decoder(monkeypatch, {"else": broken})
    assert aa.sound_vector_for("/x.mp3", 400.0, 145.0) is None


def test_a_groove_folded_with_another_bpm_is_measured_again(db):
    assert sf.groove_stale(145.0, 72.5) and sf.groove_stale(None, 145.0) and sf.groove_stale(145.0, None)
    assert not sf.groove_stale(145.0, 145.5) and not sf.groove_stale(None, None) and not sf.groove_stale(None, 20.0)
    rows = {}
    for name, now, folded, vector in (("same", 145.0, 145.0, True), ("octave", 72.5, 145.0, True),
                                      ("gained", 145.0, None, True), ("silent", 72.5, 145.0, False)):
        track = Track(absolute_path=f"/x/{name}.mp3", bpm=now)
        db.add(track)
        db.commit()
        db.add(TrackSound(track_id=track.id, method=sf.METHOD, bpm=folded, vector=_vec(1.0, 0.3) if vector else None))
        rows[name] = track.id
    db.commit()
    assert aa._sound_targets(db, force=False, track_ids=None, limit=None) == sorted([rows["octave"], rows["gained"]])
    assert aa._sound_targets(db, force=False, track_ids=[rows["gained"]], limit=None) == [rows["gained"]]
    assert aa._sound_targets(db, force=False, track_ids=None, limit=1) == [min(rows["octave"], rows["gained"])]


def test_the_phase_stores_the_bpm_it_folded_with_and_counts_the_tracks_it_left(db, monkeypatch):
    from sqlmodel import select

    monkeypatch.setattr(aa, "sound_vector_for", lambda path, duration, bpm: np.ones(sf.DIM, dtype=np.float32))
    here = Track(absolute_path="/here.wav", bpm=145.0)
    away = [Track(absolute_path=f"/away{n}.wav") for n in range(2)]
    for track in (here, *away):
        db.add(track)
    db.commit()
    job = __import__("app.jobs.worker", fromlist=["create_job"]).create_job(db, "analyze")
    monkeypatch.setattr(aa, "_source_path", lambda t: None)
    aa.detect_sounds(db, [t.id for t in away], job=job)
    assert job.processed == 2                                   # nothing decoded, both tracks are done
    monkeypatch.setattr(aa, "_source_path", lambda t: t.absolute_path)
    aa.detect_sounds(db, [here.id])
    assert db.exec(select(TrackSound)).one().bpm == 145.0


def test_the_phase_stops_between_tracks_and_waits_for_the_decks(db, monkeypatch, tmp_path):
    from sqlmodel import select

    from app.api import deck_rescue

    stop = tmp_path / "plan.json.stop"
    monkeypatch.setattr(aa, "_stop_file", stop)
    monkeypatch.setattr(aa, "_workers", lambda: 1)
    monkeypatch.setattr(aa, "PLAYBACK_POLL_S", 0.01)
    monkeypatch.setattr(aa, "_source_path", lambda t: t.absolute_path)
    events, playing = [], [True, True]
    monkeypatch.setattr(deck_rescue, "deck_playing", lambda: bool(playing) and (events.append("deck") or playing.pop()))

    def measure(path, duration, bpm):
        events.append(path)
        stop.touch()                                            # «Διακοπή» while the first track is measured
        return np.ones(sf.DIM, dtype=np.float32)

    monkeypatch.setattr(aa, "sound_vector_for", measure)
    tracks = [Track(absolute_path=f"/{n}.wav") for n in "abc"]
    for track in tracks:
        db.add(track)
    db.commit()
    result = aa.detect_sounds(db, [t.id for t in tracks])
    assert events == ["deck", "deck", "/a.wav"]                 # waited while a set played, then one track only
    assert result == {"sounds": 1, "sounds_failed": 0}
    assert [r.track_id for r in db.exec(select(TrackSound)).all()] == [tracks[0].id]


def test_the_api_process_never_loads_the_dsp_libraries(tmp_path):
    """/similar, /rating-hints and a bridge's sound term run in the API (desktop-core) process, which never imports
    librosa."""
    import os
    import subprocess
    import sys

    script = f'''
import sys
import numpy as np
from fastapi.testclient import TestClient
from sqlmodel import Session
from app.app_factory import create_app
from app.models import Track, TrackSound
app = create_app("desktop-core")
with TestClient(app) as client:
    from app.db import get_engine
    ids = []
    with Session(get_engine(), expire_on_commit=False) as session:
        for n in range(4):
            track = Track(absolute_path=f"/x/{{n}}.wav", file_name=f"{{n}}.wav", bpm=145.0)
            session.add(track)
            session.commit()
            vec = np.full({sf.DIM}, float(n), dtype="<f4")
            vec[::2] *= -1
            session.add(TrackSound(track_id=track.id, method="{sf.METHOD}", vector=vec.tobytes()))
            session.commit()
            ids.append(track.id)
    assert client.get(f"/api/tracks/{{ids[0]}}/similar").json()["items"], "no neighbours"
    assert client.get(f"/api/tracks/{{ids[0]}}/similar-order").json()["ids"], "no order"
    bridge = client.post("/api/recommend", json={{"after_track_id": ids[0], "before_track_id": ids[1], "need_bridge": True}})
    assert bridge.status_code == 200, bridge.text
    assert client.get(f"/api/tracks/{{ids[0]}}/rating-hints").status_code == 200
for name in ("scipy", "librosa", "essentia", "app.services.audio_analysis"):
    assert name not in sys.modules, name
'''
    env = {k: v for k, v in os.environ.items() if not k.startswith("CRATEMIND_")}
    env.update(CRATEMIND_DB_PATH=str(tmp_path / "catalog.sqlite"), CRATEMIND_BACKUP_DIR=str(tmp_path / "backups"),
               CRATEMIND_OUTPUT_DIR=str(tmp_path / "out"), CRATEMIND_LIBRARY_ROOTS=str(tmp_path / "lib"),
               CRATEMIND_RUNTIME_PROFILE="desktop-core")
    result = subprocess.run([sys.executable, "-c", script], env=env, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
