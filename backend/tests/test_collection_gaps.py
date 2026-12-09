"""«Κενά συλλογής» (services/collection_gaps.py): the binning, the gap rule, the lists, the `tempo:` token, and that
every cell's search term selects exactly the cell's tracks."""
from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlmodel import Session, select

from app.db import get_engine, reindex_track
from app.models import ArtistProfile, ArtistReview, AuditLog, PlayEvent, Track, TrackDJProfile
from app.services import collection_gaps as cg
from app.services import dj_stats
from app.services import search

NOW = datetime(2026, 12, 8, 22, 0, tzinfo=UTC)
TWINS = Path(__file__).parent / "fixtures" / "twins" / "play_session_gaps.json"
STATS_TWINS = Path(__file__).parent / "fixtures" / "twins" / "play_sessions.json"


# --- pure parts -------------------------------------------------------------

def _band(bpm):
    band = cg.tempo_band(bpm)
    return None if band is None else cg.tempo_bands()[band]


def test_tempo_bands_run_from_below_to_above_in_whole_number_steps():
    bands = cg.tempo_bands()
    assert bands[0] == {"id": 0, "lo": None, "hi": 129, "term": "tempo:129-"}
    assert bands[1] == {"id": 1, "lo": 130, "hi": 134, "term": "tempo:130-134"}
    assert bands[-1] == {"id": len(bands) - 1, "lo": 220, "hi": None, "term": "tempo:220+"}
    assert [b["id"] for b in bands] == list(range(len(bands)))
    assert all(b["hi"] + 1 == n["lo"] for b, n in zip(bands[1:-2], bands[2:-1]))


def test_a_half_time_tag_counts_at_its_real_tempo():
    assert _band(72)["lo"] == 140  # 144
    assert _band(144)["lo"] == 140
    assert _band(72) == _band(144)
    assert _band(95)["lo"] == 190  # a hi-tech track tagged at half time
    assert _band(99.9)["lo"] == 200  # 199.8 shows as 200 and cg.fold_tempo(100) == 100


def test_band_edges_follow_the_shown_whole_number():
    assert _band(144.49)["lo"] == 140
    assert _band(144.5)["lo"] == 145
    assert _band(129.49)["id"] == 0
    assert _band(129.5)["lo"] == 130
    assert _band(219.49)["lo"] == 215
    assert _band(219.5)["lo"] == 220
    assert _band(500)["lo"] == 220
    for nothing in (None, 0, -3, float("nan")):
        assert cg.tempo_band(nothing) is None


def test_camelot_neighbours_wrap_round_the_wheel():
    assert cg.camelot_neighbours("1A") == ["12A", "2A", "1B"]
    assert cg.camelot_neighbours("12B") == ["11B", "1B", "12A"]
    assert cg.camelot_neighbours("8A") == ["7A", "9A", "8B"]


def test_energy_terms_name_the_bands_and_no_energy():
    assert [cg.energy_term(b) for b in (*cg.ENERGY_BANDS, cg.NO_ENERGY)] == [
        "energy:0-2", "energy:3-4", "energy:5-6", "energy:7-8", "energy:9-10", "no_energy"]
    assert cg.energy_band(0) == 1 and cg.energy_band(10) == 5 and cg.energy_band(None) == cg.NO_ENERGY


def test_a_substyle_term_leaves_out_the_longer_names_that_hold_it():
    assert cg.substyle_term("full-on") == "substyle:full-on -substyle:morning-full-on -substyle:night-full-on"
    assert cg.substyle_term("hi-tech") == "substyle:hi-tech"


def test_thresholds_follow_the_map():
    assert cg.thresholds([]) == (cg.BUSY_MIN, 1)
    assert cg.thresholds([0, 1, 1, 2]) == (cg.BUSY_MIN, 1)
    assert cg.thresholds([*range(1, 21), 40]) == (19, 4)


def test_core_cells_hold_half_the_plays_and_never_one_play():
    plays = {"a": 10, "b": 6, "c": 3, "d": 1}
    assert cg.core_cells(plays) == {"a"}
    assert cg.core_cells({"a": 5, "b": 5, "c": 5}) == {"a", "b"}
    assert cg.core_cells({"a": 1, "b": 1}) == set()
    assert len(cg.core_cells({str(n): 3 for n in range(40)})) <= cg.CORE_MAX


def test_a_gap_is_thin_beside_a_busy_or_played_most_neighbour():
    counts = {"busy": 8, "played": 3, "thin": 1, "fine": 5}
    links = {"thin": ["busy"], "empty": ["busy"], "lonely": ["fine"], "quiet": ["played"], "fine": ["busy"]}
    gaps = cg.gap_rule(counts, ["thin", "empty", "lonely", "quiet", "fine"], lambda c: links.get(c, []),
                       core={"played"}, busy=7, thin=1)
    assert gaps == {"thin": "busy", "empty": "busy", "quiet": "played"}
    # A played-most neighbour that is itself thin makes no gap.
    assert cg.gap_rule({"p": 1}, ["x"], lambda c: ["p"], core={"p"}, busy=7, thin=1) == {}


def _seconds(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()


def test_sessions_follow_the_shared_vectors():
    data = json.loads(TWINS.read_text(encoding="utf-8"))
    assert data["gap_minutes"] * 60 == cg.SESSION_GAP_S
    assert data["cases"], "UNKNOWN: no session vectors"
    for case in data["cases"]:
        plays = []
        for p in case["plays"]:
            start = _seconds(p["played_at"])
            end = _seconds(p["ended_at"]) if p["ended_at"] else start + (p["played_seconds"] or 0)
            plays.append((p["id"], p["track_id"], start, end))
        index = cg.session_index(plays)
        grouped = [[] for _ in range(max(index.values()) + 1)]
        for play_id, number in sorted(index.items(), key=lambda item: next(
                (pl[2], pl[0]) for pl in plays if pl[0] == item[0])):
            grouped[number].append(play_id)
        assert grouped == case["sessions"], case["name"]


def _all_session_vectors():
    """Both twin files' cases as (name, [(play id, track id, start, end)], sessions): `play_session_gaps.json` (this
    module's) and `play_sessions.json` (dj_stats'), so neither backend copy of the session rule misses the other's cases."""
    out = []
    for case in json.loads(TWINS.read_text(encoding="utf-8"))["cases"]:
        plays = []
        for p in case["plays"]:
            start = _seconds(p["played_at"])
            end = _seconds(p["ended_at"]) if p["ended_at"] else start + (p["played_seconds"] or 0)
            plays.append((p["id"], p["track_id"], start, end))
        out.append((case["name"], plays, case["sessions"]))
    for case in json.loads(STATS_TWINS.read_text(encoding="utf-8"))["cases"]:
        plays = []
        for p in case["plays"]:
            start = _seconds(p["start"])
            plays.append((p["id"], p["id"], start, dj_stats.play_end(start, _seconds(p["end"]) if p["end"] else None, p["seconds"])))
        out.append((case["name"], plays, case["sessions"]))
    return out


def test_both_backend_session_rules_agree_on_every_shared_vector():
    assert cg.SESSION_GAP_S == dj_stats.SESSION_GAP_S
    cases = _all_session_vectors()
    assert cases, "UNKNOWN: no session vectors"
    for name, plays, sessions in cases:
        order = sorted(plays, key=lambda pl: (pl[2], pl[0]))
        index = cg.session_index(plays)
        grouped = [[] for _ in range(max(index.values()) + 1)]
        for pl in order:
            grouped[index[pl[0]]].append(pl[0])
        assert grouped == sessions, f"collection_gaps: {name}"
        got = dj_stats.group_sessions([dj_stats.Play(*pl) for pl in plays])
        assert [[p.id for p in s] for s in got] == sessions, f"dj_stats: {name}"


def test_sessions_by_track_counts_each_session_once():
    hour = 3600
    plays = [(1, 7, 0, 300), (2, 7, 400, 700), (3, 7, 10 * hour, 10 * hour + 60), (4, 8, 10 * hour + 100, 10 * hour + 200)]
    assert cg.sessions_by_track(plays) == {7: 2, 8: 1}


def test_gems_rank_bangers_first_then_the_most_played_then_the_longest_unplayed():
    rows = [("approved", 9, 100.0, 1), ("weapon", 0, None, 2), ("weapon", 3, 50.0, 3), ("weapon", 3, 20.0, 4)]
    ranked = sorted(rows, key=lambda r: cg.gem_order(r[0], r[1], r[2], r[3]))
    assert [r[3] for r in ranked] == [4, 3, 2, 1]


# --- on a library -----------------------------------------------------------

def _add(session, n, *, status="approved", bpm=145.0, key="8A", energy=None, substyle=None, artist="Act",
         missing=False, plays=(), last_days=None):
    track = Track(absolute_path=f"/lib/{n}.wav", title=f"Track {n}", artist=artist, artist_normalized=artist.lower(),
                  bpm=bpm, key_text=key, missing=missing, play_count=len(plays),
                  last_played_at=None if last_days is None else NOW - timedelta(days=last_days))
    session.add(track)
    session.commit()
    session.refresh(track)
    session.add(TrackDJProfile(track_id=track.id, personal_status=status, energy=energy, psy_substyle=substyle))
    for start in plays:
        session.add(PlayEvent(track_id=track.id, played_at=start, ended_at=start + timedelta(minutes=6),
                              played_seconds=360, deck="A"))
    session.commit()
    reindex_track(session, track.id)
    return track.id


def _library(session):
    day = NOW - timedelta(days=5)
    other = NOW - timedelta(days=20)
    ids = {}
    for n in range(8):  # a busy cell: 8A at 180-184
        ids[f"busy{n}"] = _add(session, f"busy{n}", status="weapon", bpm=181, key="8A", energy=8, substyle="hi-tech",
                               plays=(day + timedelta(minutes=10 * n), other + timedelta(minutes=10 * n)), last_days=5)
    ids["thin"] = _add(session, "thin", bpm=182, key="9A", energy=6, substyle="hi-tech", last_days=200)
    ids["half"] = _add(session, "half", bpm=91, key="8A", substyle="hi-tech")  # 182 at half time
    ids["testing"] = _add(session, "testing", status="testing", bpm=146, key="3B", substyle="full-on")
    ids["morning"] = _add(session, "morning", bpm=144, key="3B", substyle="morning-full-on")
    ids["retired"] = _add(session, "retired", status="retired", bpm=182, key="9A")
    ids["avoid"] = _add(session, "avoid", status="avoid", bpm=182, key="9A")
    ids["missing"] = _add(session, "missing", status="weapon", bpm=182, key="9A", missing=True)
    ids["slow"] = _add(session, "slow", bpm=128, key="1A")
    ids["fast"] = _add(session, "fast", bpm=230, key="1A")
    ids["nokey"] = _add(session, "nokey", key=None)
    ids["nobpm"] = _add(session, "nobpm", bpm=None)
    ids["byartist"] = _add(session, "byartist", bpm=150, key="5A", artist="Forest Act")
    profile = ArtistProfile(normalized_name="forest act", canonical_name="Forest Act", primary_subgenre="Forest")
    session.add(profile)
    session.commit()
    session.refresh(profile)
    session.add(ArtistReview(artist_id=profile.id, baseline_json="{}", state="confirmed", confirmed_at=NOW))
    session.commit()
    return ids


def _cell(report, name, row, col):
    return next((c for c in report[name]["cells"] if c["row"] == row and c["col"] == col), None)


def test_the_maps_count_only_the_playable_tracks(db):
    ids = _library(db)
    report = cg.collection_gaps(db, "", NOW)
    assert report["total"] == len(ids) - 3  # not retired, avoid or missing
    km = report["key_map"]
    band = cg.tempo_band(181)
    assert _cell(report, "key_map", "8A", band)["count"] == 9  # eight busy tracks and the half-time tag
    assert _cell(report, "key_map", "9A", band)["count"] == 1
    assert km["no_key"] == 1 and km["no_tempo"] == 1
    assert _cell(report, "key_map", "1A", 0)["count"] == 1
    assert _cell(report, "key_map", "1A", len(km["cols"]) - 1)["count"] == 1
    em = report["energy_map"]
    rows = [r["id"] for r in em["rows"]]
    assert rows == ["full-on", "morning-full-on", "forest", "hi-tech"]  # in the pickable order, only those with tracks
    assert _cell(report, "energy_map", "hi-tech", 4)["count"] == 8
    assert _cell(report, "energy_map", "forest", cg.NO_ENERGY)["count"] == 1  # the artist's confirmed genre
    assert em["no_substyle"] == 4  # slow, fast, nokey, nobpm


def _check_cell_terms(db, report):
    cols = {c["id"]: c["term"] for c in report["key_map"]["cols"]}
    checked = 0
    for cell in report["key_map"]["cells"]:
        term = f"{report['query']} key:{cell['row']} {cols[cell['col']]}"
        assert search.count(db, term) == cell["count"], cell
        checked += 1
    rows = {r["id"]: r["term"] for r in report["energy_map"]["rows"]}
    ecols = {str(c["id"]): c["term"] for c in report["energy_map"]["cols"]}
    for cell in report["energy_map"]["cells"]:
        term = f"{report['query']} {rows[cell['row']]} {ecols[str(cell['col'])]}"
        assert search.count(db, term) == cell["count"], cell
        checked += 1
    assert checked >= 10


def test_every_cell_term_selects_exactly_its_tracks(db):
    _library(db)
    _check_cell_terms(db, cg.collection_gaps(db, "", NOW))


def test_odd_sub_genre_values_land_where_the_search_finds_them(db):
    ids = _library(db)
    odd = {name: _add(db, name, substyle=value, energy=8) for name, value in (
        ("cased", "Hi-Tech"), ("padded", " hi-tech "), ("longer", "dark hi-tech"), ("two", "forest hi-tech"),
        ("unknown", "minimal techno"))}
    blank = _add(db, "blank", substyle="   ", energy=8, artist="Forest Act")  # a blank own value: no artist fallback
    report = cg.collection_gaps(db, "", NOW)
    _check_cell_terms(db, report)
    assert _cell(report, "energy_map", "hi-tech", 4)["count"] == 8 + 4  # cased, padded, longer, two
    assert _cell(report, "energy_map", "forest", 4)["count"] == 1  # two
    assert report["energy_map"]["other_substyle"] == 2  # unknown, blank
    assert cg.substyle_rows("Morning-Full-On") == ["morning-full-on"]
    assert cg.substyle_rows("   ") == [] and cg.substyle_rows(None) == []
    assert ids and odd and blank


def test_the_busy_cell_is_played_most_and_its_thin_neighbour_is_a_gap(db):
    _library(db)
    report = cg.collection_gaps(db, "", NOW)
    band = cg.tempo_band(181)
    busy = _cell(report, "key_map", "8A", band)
    assert busy["core"] and busy["plays"] == 16
    thin = _cell(report, "key_map", "9A", band)
    assert thin["gap"] == {"row": "8A", "col": band, "count": 9}
    empty = _cell(report, "key_map", "7A", band)  # an empty neighbour is a gap too
    assert empty["count"] == 0 and empty["gap"]["row"] == "8A"
    assert _cell(report, "key_map", "8A", band + 1) is None  # tempo neighbours are not harmonic ones
    assert _cell(report, "key_map", "8B", band) is None  # nor is the relative key (psytrance is nearly all minor)


def test_the_report_follows_the_search(db):
    _library(db)
    report = cg.collection_gaps(db, "substyle:full-on", NOW)
    assert report["total"] == 2
    filled = [c for c in report["key_map"]["cells"] if c["count"]]
    assert {c["row"] for c in filled} == {"3B"} and sum(c["count"] for c in filled) == 2


def test_gems_are_the_ready_filters_tracks(db):
    _library(db)
    # Counted from the present, the report's gems are exactly the ready filter's (whose `not_recent:` reads the clock).
    gems = cg.collection_gaps(db, "", datetime.now(UTC))["gems"]
    expected = set(search.ids(db, cg.GEM_QUERY))
    assert gems["total"] == len(expected)
    assert {t["id"] for t in gems["tracks"]} == expected
    assert cg.GEM_QUERY.replace(f" not_recent:{cg.GEM_DAYS}", "") == cg.GEM_SCOPE


def test_gems_count_their_days_from_the_reports_now(db):
    ids = _library(db)
    gems = cg.collection_gaps(db, "", NOW)["gems"]
    expected = {ids[name] for name in ("thin", "half", "morning", "slow", "fast", "nokey", "nobpm", "byartist")}
    assert {t["id"] for t in gems["tracks"]} == expected and gems["total"] == len(expected)
    # All approved and never played but one, played 200 days ago: it comes first.
    assert gems["tracks"][0]["id"] == ids["thin"]
    # A hundred days on, the bangers last played five days before NOW are gems too, and come first.
    later = cg.collection_gaps(db, "", NOW + timedelta(days=100))["gems"]
    assert {t["id"] for t in later["tracks"]} == expected | {ids[f"busy{n}"] for n in range(8)}
    assert later["tracks"][0]["status"] == "weapon"


def test_an_untagged_file_is_named_by_its_file_name(db):
    ids = _library(db)
    track = db.get(Track, ids["thin"])
    track.title, track.file_name = "", "thin.wav"
    db.add(track)
    db.commit()
    gems = cg.collection_gaps(db, "", NOW)["gems"]
    assert next(t for t in gems["tracks"] if t["id"] == ids["thin"])["title"] == "thin.wav"


def test_most_played_counts_sessions_of_the_last_days(db):
    ids = _library(db)
    report = cg.collection_gaps(db, "", NOW)
    most = report["most_played"]
    # Each busy track was played in two sessions (5 and 20 days ago); the plays of one evening are one session.
    assert most["total"] == 8
    assert {t["id"] for t in most["tracks"]} == {ids[f"busy{n}"] for n in range(8)}
    assert all(t["sessions"] == 2 and t["recent_plays"] == 2 for t in most["tracks"])
    narrowed = cg.collection_gaps(db, "substyle:full-on", NOW)
    assert narrowed["most_played"]["total"] == 0


def test_most_played_lists_only_playable_tracks(db):
    ids = _library(db)
    for name in ("retired", "avoid"):
        for days in (3, 30):
            db.add(PlayEvent(track_id=ids[name], played_at=NOW - timedelta(days=days),
                             ended_at=NOW - timedelta(days=days) + timedelta(minutes=6), played_seconds=360, deck="A"))
    db.commit()
    chosen = {t["id"] for t in cg.collection_gaps(db, "", NOW)["most_played"]["tracks"]}
    assert chosen == {ids[f"busy{n}"] for n in range(8)}


def test_a_break_of_exactly_the_gap_stays_one_session_through_the_database(db):
    # Stored times, read back through the database: SQLite's julianday turned into seconds split 306 of the 1,380
    # minute-aligned 30-minute breaks of a day (20:10 then 20:40 among them).
    track = _add(db, "evening", status="weapon")
    other = _add(db, "other", status="weapon")
    day = NOW.replace(hour=0, minute=0) - timedelta(days=2)
    for minute in range(0, 1380, 7):
        start = day + timedelta(minutes=minute)
        db.add(PlayEvent(track_id=track, played_at=start, ended_at=start, played_seconds=0, deck="A"))
    db.commit()
    most = cg.collection_gaps(db, "", NOW)["most_played"]
    assert all(t["id"] != track for t in most["tracks"])  # never two sessions: each break is 7 minutes
    first = day - timedelta(days=1) + timedelta(minutes=5)  # 00:05 then 00:35: one of the pairs julianday split
    for start in (first, first + timedelta(minutes=30)):
        db.add(PlayEvent(track_id=other, played_at=start, ended_at=start, played_seconds=0, deck="A"))
    db.commit()
    assert all(t["id"] != other for t in cg.collection_gaps(db, "", NOW)["most_played"]["tracks"])
    for minute in range(1380):
        a = day + timedelta(minutes=minute)
        b = a + timedelta(minutes=30)
        assert cg.sessions_by_track([(1, 1, cg._seconds(a.replace(tzinfo=None)), cg._seconds(a.replace(tzinfo=None))),
                                     (2, 1, cg._seconds(b.replace(tzinfo=None)), cg._seconds(b))]) == {1: 1}


def test_tempo_token_folds_half_time_and_keeps_whole_number_edges(db):
    ids = _library(db)
    found = set(search.ids(db, "tempo:180-184"))
    assert ids["half"] in found and ids["busy0"] in found and ids["thin"] in found
    assert set(search.ids(db, "bpm:180-184")) == found - {ids["half"]}
    assert ids["fast"] in set(search.ids(db, "tempo:220+"))
    assert ids["slow"] in set(search.ids(db, "tempo:129-"))
    assert ids["slow"] not in set(search.ids(db, "tempo:130+"))
    assert ids["nobpm"] in set(search.ids(db, "-tempo:100+"))
    assert ids["half"] in set(search.ids(db, "tempo:182"))


def test_tempo_token_edges_are_the_bands_edges_for_fractional_bpms(db):
    # The view's band of a BPM and the band's term must agree on every edge, the folded half-time ones included.
    edges = (129.49, 129.5, 134.49, 134.5, 144.49, 144.5, 219.49, 219.5, 99.9, 100.0, 64.74, 64.75, 72.25)
    ids = {bpm: _add(db, f"edge{bpm}", bpm=bpm) for bpm in edges}
    bands = cg.tempo_bands()
    for bpm, track_id in ids.items():
        holding = [band["id"] for band in bands if track_id in set(search.ids(db, band["term"]))]
        assert holding == [cg.tempo_band(bpm)], bpm


def test_route_answers_the_report_and_writes_nothing(client):
    with Session(get_engine()) as session:
        _library(session)
        audits = len(session.exec(select(AuditLog)).all())
    response = client.get("/api/tracks/collection-gaps")
    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 17 and body["key_map"]["cells"] and "gems" in body and "most_played" in body
    assert client.get("/api/tracks/collection-gaps", params={"q": "substyle:full-on"}).json()["total"] == 2
    with Session(get_engine()) as session:
        assert len(session.exec(select(AuditLog)).all()) == audits
