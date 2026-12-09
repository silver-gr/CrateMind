"""«Στατιστικά DJ» (services/dj_stats.py, GET /api/history/stats): the statistics on hand-built histories, the session
rule against its frontend twin's vectors, and a route that writes nothing."""
from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlmodel import Session

from app.models import PlayEvent, Track, TrackDJProfile
from app.services import dj_stats
from app.services.dj_stats import Play

TWINS = Path(__file__).parent / "fixtures" / "twins" / "play_sessions.json"


def _ts(value: str) -> float:
    return datetime.fromisoformat(value).timestamp()


def test_sessions_follow_the_shared_vectors():
    cases = json.loads(TWINS.read_text())["cases"]
    assert len(cases) >= 5
    for case in cases:
        plays = []
        for row in case["plays"]:
            start = _ts(row["start"])
            end = _ts(row["end"]) if row["end"] else None
            plays.append(Play(row["id"], row["id"], start, dj_stats.play_end(start, end, row["seconds"])))
        got = [[p.id for p in s] for s in dj_stats.group_sessions(plays)]
        assert got == case["sessions"], case["name"]


@pytest.mark.parametrize(("a", "b", "step"), [
    ("8A", "8A", "same"),
    ("Am", "8A", "same"),               # spelling does not matter
    ("8A", "9A", "adjacent"),
    ("8A", "7A", "adjacent"),
    ("12B", "1B", "adjacent"),          # round the wheel
    ("1A", "12A", "adjacent"),
    ("8A", "8B", "relative"),
    ("8A", "9B", "other"),              # a diagonal is no named move
    ("8A", "10A", "other"),
    ("8A", None, "unknown"),
    (None, "8A", "unknown"),
    ("8A", "not a key", "unknown"),
])
def test_key_steps(a, b, step):
    assert dj_stats.key_step(a, b) == step


def test_bpm_jumps_fold_only_a_half_time_reading():
    assert dj_stats.folded_jump(142.0, 71.0) == 0.0
    assert dj_stats.folded_jump(71.0, 142.0) == 0.0
    assert dj_stats.folded_jump(180.0, 95.0) == pytest.approx(10.0)      # 190 is inside 8% of 180
    assert dj_stats.folded_jump(146.0, 200.0) == pytest.approx(54.0)     # 3:4 stays far
    assert dj_stats.folded_jump(140.0, 145.0) == pytest.approx(5.0)
    assert dj_stats.folded_jump(140.0, 135.5) == pytest.approx(-4.5)
    assert dj_stats.folded_jump(None, 140.0) is None
    assert dj_stats.folded_jump(140.0, 0) is None


def test_jump_bins_are_symmetric_and_clipped():
    assert [dj_stats.jump_bin(x) for x in (0.0, 0.9, -0.9, 1.0, -1.0, 2.9, 3.0, -3.0, 19.0, 21.0, -55.0)] == \
        [0, 0, 0, 2, -2, 2, 4, -4, 20, 20, -20]


def test_the_curve_follows_the_deck_mixed_in_last_and_folds_half_time():
    # A plays 0-10 min, B comes in at 6 and plays to 16; minute 7 (its middle, 7:30) is B's.
    s = [Play(1, 10, 0, 600), Play(2, 20, 360, 960)]
    other = [Play(3, 30, 5000, 5000 + 300)]
    points = dj_stats.bpm_curve([s, other], {10: 140.0, 20: 72.0, 30: 150.0})
    by_minute = {p["minute"]: p for p in points}
    assert by_minute[0]["sessions"] == 2 and by_minute[0]["median"] == 145.0
    assert by_minute[0]["low"] == 142.5 and by_minute[0]["high"] == 147.5  # inclusive quartiles
    assert by_minute[7] == {"minute": 7, "median": 144.0, "low": 144.0, "high": 144.0, "sessions": 1}
    assert max(by_minute) == 15


def test_energy_by_position_counts_bands_and_skips_short_sessions():
    long = [Play(1, 1, 0, 100), Play(2, 2, 100, 200), Play(3, 3, 950, 1000)]
    short = [Play(4, 1, 5000, 5100), Play(5, 2, 5100, 5200)]
    bins = dj_stats.energy_by_position([long, short], {1: 2, 2: None, 3: 5})
    assert bins[0] == [0, 0, 1, 0, 0, 0]
    assert bins[1] == [1, 0, 0, 0, 0, 0]
    assert bins[9] == [0, 0, 0, 0, 0, 1]
    assert sum(map(sum, bins)) == 3


def test_transitions_skip_a_track_loaded_again():
    s = [Play(1, 5, 0, 10), Play(2, 5, 20, 30), Play(3, 6, 40, 50)]
    assert dj_stats.transitions([s]) == [(5, 6)]


def _seed(session: Session) -> dict[str, int]:
    ids = {}
    for name, bpm, key, energy, substyle in (
        ("a", 140.0, "8A", 4, "psytrance"), ("b", 142.0, "9A", 8, None), ("c", 71.0, "8B", None, "forest"),
        ("d", None, None, 10, None), ("e", 145.0, "3A", None, None),
    ):
        track = Track(absolute_path=f"/x/{name}.wav", file_name=f"{name}.wav", title=name.upper(),
                      artist="Same Artist" if name in "ab" else f"Artist {name}", bpm=bpm, key_text=key)
        session.add(track)
        session.flush()
        ids[name] = track.id
        if energy or substyle:
            session.add(TrackDJProfile(track_id=track.id, energy=energy, psy_substyle=substyle))
    session.commit()
    return ids


def _play(session, track_id, start: datetime, minutes: float, deck="A"):
    session.add(PlayEvent(track_id=track_id, deck=deck, played_at=start, ended_at=start + timedelta(minutes=minutes),
                          played_seconds=minutes * 60))


def test_compute_on_a_hand_built_history(db):
    ids = _seed(db)
    now = datetime(2026, 12, 9, 3, 0, tzinfo=UTC)
    first = datetime(2026, 10, 30, 22, 0, tzinfo=UTC)  # a session that starts on 31 Oct in UTC+2
    # Session 1: a -> b -> c -> a -> b (two decks, overlapping by a minute).
    t = first
    for name in ("a", "b", "c", "a", "b"):
        _play(db, ids[name], t, 6, deck="A" if name in "ac" else "B")
        t += timedelta(minutes=5)
    # Session 2, 40 days later: a -> b -> d -> e.
    t = now - timedelta(days=3)
    for name in ("a", "b", "d", "e"):
        _play(db, ids[name], t, 5)
        t += timedelta(minutes=5)
    # A set marked as played without a deck: left out.
    db.add(PlayEvent(track_id=ids["e"], set_id=None, played_at=now - timedelta(days=1)))
    db.commit()

    out = dj_stats.compute(db, now=now.timestamp(), tz=timezone(timedelta(hours=2)))
    totals = out["totals"]
    assert (totals["plays"], totals["without_deck"], totals["sessions"], totals["tracks"]) == (9, 1, 2, 5)
    assert totals["hours"] == pytest.approx((26 + 20) / 60, abs=0.01)
    assert [m["month"] for m in out["months"]] == ["2026-10", "2026-11", "2026-12"]
    assert [m["sessions"] for m in out["months"]] == [1, 0, 1]

    # Moves: a>b adjacent, b>c other (9A->8B), c>a relative, a>b adjacent, a>b adjacent, b>d unknown, d>e unknown.
    assert out["key_steps"] == {"same": 0, "adjacent": 3, "relative": 1, "other": 1, "unknown": 2}
    jumps = out["bpm_jumps"]
    assert jumps["unknown"] == 2
    counts = {b["delta"]: b["count"] for b in jumps["bins"] if b["count"]}
    # a>b +2 (x3), b>c 71 folds to 142: 0, c>a 71 folds to 142: -2.
    assert counts == {2: 3, 0: 1, -2: 1}
    assert jumps["in_pitch_range"] == 5

    assert out["pairs"] == [{"from": {"id": ids["a"], "artist": "Same Artist", "title": "A"},
                             "to": {"id": ids["b"], "artist": "Same Artist", "title": "B"}, "count": 3}]

    recent = out["top"]["30"]
    assert recent["plays"] == 4
    assert {t["id"] for t in recent["tracks"]} == {ids[n] for n in "abde"}
    assert recent["artists"][0] == {"artist": "Same Artist", "plays": 2}
    everything = out["top"]["all"]
    assert everything["plays"] == 9
    assert everything["tracks"][0]["plays"] == 3 and everything["tracks"][0]["id"] in (ids["a"], ids["b"])
    styles = {s["substyle"]: s["plays"] for s in everything["substyles"]}
    assert styles == {"psytrance": 3, "forest": 1, None: 5}

    bins = out["energy_by_position"]
    assert sum(map(sum, bins)) == 9
    assert sum(row[4] for row in bins) == 3          # b's energy 8 is band 4
    assert out["bpm_curve"][0]["sessions"] == 2


def test_compute_without_plays(db):
    out = dj_stats.compute(db, now=datetime(2026, 12, 9, tzinfo=UTC).timestamp())
    assert out["totals"]["sessions"] == 0 and out["months"] == [] and out["pairs"] == []
    assert out["bpm_curve"] == [] and out["top"]["all"]["tracks"] == []


def _digest(path: Path) -> str:
    con = sqlite3.connect(path)
    try:
        return hashlib.sha256("\n".join(con.iterdump()).encode()).hexdigest()
    finally:
        con.close()


def test_route_reads_and_writes_nothing(client, tmp_path):
    from app.db import get_engine

    with Session(get_engine(), expire_on_commit=False) as session:
        ids = _seed(session)
        start = datetime.now(UTC) - timedelta(hours=2)
        _play(session, ids["a"], start, 6)
        _play(session, ids["b"], start + timedelta(minutes=5), 6, deck="B")
        session.commit()
    before = _digest(tmp_path / "test.sqlite")
    r = client.get("/api/history/stats")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["totals"]["sessions"] == 1 and body["key_steps"]["adjacent"] == 1
    assert set(body) == {"totals", "months", "top", "bpm_curve", "key_steps", "bpm_jumps", "energy_by_position", "pairs"}
    assert _digest(tmp_path / "test.sqlite") == before


def test_heard_end_caps_a_paused_play():
    assert dj_stats.heard_end(0.0, 9 * 3600.0, 719.0) == 719.0        # paused for hours: what was heard
    assert dj_stats.heard_end(0.0, 300.0, 360.0) == 300.0             # never past the recorded end
    assert dj_stats.heard_end(0.0, 300.0, None) == 300.0
    assert dj_stats.heard_end(0.0, None, 200.0) == 200.0


def test_a_paused_deck_counts_no_pause(db):
    ids = _seed(db)
    t = datetime(2026, 12, 1, 2, 0, tzinfo=UTC)
    _play(db, ids["a"], t, 6)
    # b starts 5 minutes in, is heard 12 minutes, then sits paused until the morning.
    db.add(PlayEvent(track_id=ids["b"], deck="B", played_at=t + timedelta(minutes=5),
                     ended_at=t + timedelta(hours=9), played_seconds=12 * 60))
    _play(db, ids["e"], t + timedelta(hours=9, minutes=1), 6)
    db.commit()
    out = dj_stats.compute(db, now=(t + timedelta(days=1)).timestamp(), tz=UTC)
    totals = out["totals"]
    assert totals["sessions"] == 2
    assert totals["hours"] == pytest.approx((17 + 6) / 60, abs=0.01)
    assert totals["longest_minutes"] == 17.0
    assert max(p["minute"] for p in out["bpm_curve"]) == 16


def test_a_start_exactly_the_gap_after_an_end_stays_through_the_database(db):
    ids = _seed(db)
    t = datetime(2026, 12, 1, 20, 0, 0, 123456, tzinfo=UTC)
    for i in range(40):  # many starts, so a julianday rounding hair would show on some of them
        start = t + timedelta(days=i, seconds=i * 7.123)
        _play(db, ids["a"], start, 5)
        _play(db, ids["b"], start + timedelta(minutes=35), 5)  # 5 minutes heard, then exactly 30 minutes of silence
    db.commit()
    assert dj_stats.compute(db, now=(t + timedelta(days=60)).timestamp(), tz=UTC)["totals"]["sessions"] == 40


def test_placeholder_credits_never_rank(db):
    ids = _seed(db)
    track = db.get(Track, ids["e"])
    track.artist = "Downloaded by MediaHuman"
    db.add(track)
    _play(db, ids["e"], datetime(2026, 12, 1, 20, 0, tzinfo=UTC), 5)
    db.commit()
    out = dj_stats.compute(db, now=datetime(2026, 12, 2, tzinfo=UTC).timestamp(), tz=UTC)
    assert out["top"]["all"]["artists"] == []
