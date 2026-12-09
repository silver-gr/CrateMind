"""«Κενά συλλογής»: where the tracks the DJ can play are thin or thick, and the gems he has not played for a while.

Read-only. Everything is counted over the tracks the search `q` selects (its `limit:N` included; blank: every track)
that are also *playable*: status approved, banger (`weapon`) or testing, and not missing (`PLAYABLE_QUERY`). Two maps:

- Camelot key (24) x tempo band. The tempo is the BPM the Library shows, doubled when it is under `FOLD_BELOW`
  (a 72 BPM tag of a 144 track counts at 144: the search token `tempo:` folds the same way), in `BAND_WIDTH`-wide
  bands from `BAND_START` to `BAND_END`, with one band below and one above. Whole-number bounds read as `bpm:` does:
  the band 140-144 is [139.5, 144.5).
- Energy band (the five DJ bands, and no energy) x sub-genre (the pickable ones; the track's own sub-genre, else its
  artist's confirmed genre, as the Library shows it). A track lands in every row whose `substyle:` term matches it, the
  way the search reads that term (a folded part of the name: «Hi-Tech » and «dark hi-tech» are hi-tech rows too).

Every row, column and cell carries the search term that selects exactly its tracks, so a click in the view narrows the
Library's search to the cell (`tests/test_collection_gaps.py` compares each cell's count with that search's).

A cell is *played most* when it holds the plays of the last `PLAYED_DAYS` days that, taken from the most played cell
down, make up half of them (at most `CORE_MAX` cells, each with at least `CORE_MIN_PLAYS`). A cell is a *gap* when it is
thin (at most `thin` tracks) and a neighbour is busy (at least `busy` tracks) or played most (`gap_rule`). In the key
map a cell's neighbours are one step round the wheel on the same ring (8A: 7A and 9A) in the same tempo band, since a
few BPM are a pitch-fader move and a key is not, and the relative key is left out (psytrance is nearly all minor, so
every busy minor cell made its major twin a gap); in the energy map, the energy bands either side within the
sub-genre. `busy` is the BUSY_QUANTILE of those cells' non-empty counts (at least BUSY_MIN), `thin` a quarter of it
(at least THIN_MIN): on the owner's backup (611 playable tracks, 2026-12-08) busy 7, thin 1.

The lists: «Ξεχασμένα διαμάντια» are the approved and banger tracks not played for `GEM_DAYS` days or never
(`GEM_QUERY`, the same tracks), banger first, then the ones played most before, then the longest unplayed;
«Πολυπαιγμένα» are the playable tracks played in at least `MOST_PLAYED_MIN_SESSIONS` sessions of the last `RECENT_DAYS` days.
A session is the history page's (`groupSessions` in frontend/src/lib/playHistory.ts): plays in start order, a new one
when a play starts more than `SESSION_GAP_S` after the latest end so far (twin vectors:
backend/tests/fixtures/twins/play_session_gaps.json).
"""
from __future__ import annotations

import math
import time
from collections import Counter, defaultdict
from collections.abc import Callable, Hashable, Iterable
from datetime import UTC, datetime, timedelta

from sqlalchemy import func
from sqlmodel import Session, select

from ..artist_vocab import ALLOWED_ARTIST_GENRES, artist_substyle
from ..models import PlayEvent, Track, TrackDJProfile
from . import search, taste_profile
from .musical_key import ALL_CAMELOT
from .sql_ids import ids_in
from .text_fold import fold_text

PLAYABLE_STATUSES = ("approved", "weapon", "testing")
PLAYABLE_QUERY = "status:approved,weapon,testing -missing"
GEM_DAYS = 90
GEM_QUERY = f"status:approved,weapon not_recent:{GEM_DAYS} -missing"
# GEM_QUERY without its `not_recent:` (which reads the clock): the report applies the days against its own `now`.
GEM_SCOPE = "status:approved,weapon -missing"
GEM_LIMIT = 60

FOLD_BELOW = 100.0
BAND_START = 130
BAND_END = 220
BAND_WIDTH = 5

PLAYED_DAYS = 180
CORE_SHARE = 0.5
CORE_MAX = 12
CORE_MIN_PLAYS = 2

RECENT_DAYS = 90
SESSION_GAP_S = 30 * 60
MOST_PLAYED_MIN_SESSIONS = 2
MOST_PLAYED_LIMIT = 40

# A busy cell holds at least BUSY_MIN tracks, and at least the BUSY_QUANTILE of the map's non-empty cells.
BUSY_MIN = 4
BUSY_QUANTILE = 0.9
# A thin cell holds at most a quarter of `busy` (at least THIN_MIN).
THIN_MIN = 1

SUBSTYLES = tuple(artist_substyle(genre) for genre in ALLOWED_ARTIST_GENRES)
ENERGY_BANDS = (1, 2, 3, 4, 5)
NO_ENERGY = "none"


# --- tempo ------------------------------------------------------------------

def fold_tempo(bpm: float | None) -> float | None:
    """The BPM in the psy octave: doubled under FOLD_BELOW; None for no BPM. Twin of `tempo:` in services/search.py."""
    if bpm is None or not math.isfinite(bpm) or bpm <= 0:
        return None
    return bpm * 2 if bpm < FOLD_BELOW else bpm


def tempo_bands() -> list[dict]:
    """The tempo columns, lowest first: `id` (0 = below BAND_START, the last = BAND_END and above), the whole-number
    bounds (`lo`/`hi`, None at an open end) and the search term."""
    bands = [{"id": 0, "lo": None, "hi": BAND_START - 1, "term": f"tempo:{BAND_START - 1}-"}]
    for n, lo in enumerate(range(BAND_START, BAND_END, BAND_WIDTH), start=1):
        bands.append({"id": n, "lo": lo, "hi": lo + BAND_WIDTH - 1, "term": f"tempo:{lo}-{lo + BAND_WIDTH - 1}"})
    bands.append({"id": len(bands), "lo": BAND_END, "hi": None, "term": f"tempo:{BAND_END}+"})
    return bands


def tempo_band(bpm: float | None) -> int | None:
    """The tempo column a shown BPM falls in (after the fold); None without a BPM."""
    tempo = fold_tempo(bpm)
    if tempo is None:
        return None
    if tempo < BAND_START - 0.5:
        return 0
    if tempo >= BAND_END - 0.5:
        return (BAND_END - BAND_START) // BAND_WIDTH + 1
    return int((tempo - (BAND_START - 0.5)) // BAND_WIDTH) + 1


# --- keys and energy --------------------------------------------------------

def camelot_neighbours(code: str) -> list[str]:
    """One step round the wheel either way, and the relative major / minor."""
    number, side = int(code[:-1]), code[-1]
    return [f"{(number - 2) % 12 + 1}{side}", f"{number % 12 + 1}{side}", f"{number}{'B' if side == 'A' else 'A'}"]


def energy_band(value: int | None) -> int | str:
    band = taste_profile.band_of("energy", value)
    return NO_ENERGY if band is None else band


def energy_term(band: int | str) -> str:
    if band == NO_ENERGY:
        return "no_energy"
    lo = 0 if band == 1 else taste_profile.band_value("energy", band - 1) + 1
    return f"energy:{lo}-{taste_profile.band_value('energy', band)}"


def _longer(substyle: str) -> list[str]:
    return [other for other in SUBSTYLES if other != substyle and substyle in other]


def substyle_term(substyle: str) -> str:
    """`substyle:` matches a part of the name, so a name that holds another one (full-on in morning-full-on) leaves
    the longer ones out."""
    return " ".join([f"substyle:{substyle}", *(f"-substyle:{other}" for other in _longer(substyle))])


def substyle_rows(value: str | None) -> list[str]:
    """The energy map's rows a track's sub-genre lands in: those whose `substyle_term` the search matches it with
    (a folded part of the name, the longer names left out). None, one, or for a name such as «forest hi-tech», two."""
    folded = fold_text(value or "")
    if not folded:
        return []
    return [s for s in SUBSTYLES
            if fold_text(s) in folded and not any(fold_text(other) in folded for other in _longer(s))]


# --- the rules --------------------------------------------------------------

def thresholds(counts: Iterable[int]) -> tuple[int, int]:
    """(busy, thin) for a map's cell counts."""
    filled = sorted(count for count in counts if count > 0)
    quantile = filled[min(len(filled) - 1, int(len(filled) * BUSY_QUANTILE))] if filled else 0
    busy = max(BUSY_MIN, quantile)
    return busy, max(THIN_MIN, busy // 4)


def core_cells(plays: dict[Hashable, int]) -> set:
    """The most played cells that together hold half the plays (at most CORE_MAX, each at least CORE_MIN_PLAYS)."""
    total = sum(plays.values())
    core: set = set()
    held = 0
    for cell, count in sorted(plays.items(), key=lambda item: (-item[1], str(item[0]))):
        if held >= total * CORE_SHARE or len(core) >= CORE_MAX or count < CORE_MIN_PLAYS:
            break
        core.add(cell)
        held += count
    return core


def gap_rule(counts: dict[Hashable, int], cells: Iterable[Hashable], neighbours: Callable[[Hashable], Iterable],
             core: set, busy: int, thin: int) -> dict[Hashable, Hashable]:
    """{gap cell: its fullest busy or played-most neighbour} for the thin cells among `cells`."""
    gaps = {}
    for cell in cells:
        if counts.get(cell, 0) > thin:
            continue
        near = [n for n in neighbours(cell) if counts.get(n, 0) >= busy or (n in core and counts.get(n, 0) > thin)]
        if near:
            gaps[cell] = max(near, key=lambda n: (counts.get(n, 0), str(n)))
    return gaps


def session_index(plays: Iterable[tuple[int, int, float, float]], gap_s: float = SESSION_GAP_S) -> dict[int, int]:
    """{play id: its session's number, oldest 0}, from (play id, track id, start, end) in seconds."""
    out = {}
    session_no = -1
    end = -math.inf
    for play_id, _track_id, start, stop in sorted(plays, key=lambda p: (p[2], p[0])):
        if session_no < 0 or start > end + gap_s:
            session_no += 1
            end = start
        out[play_id] = session_no
        end = max(end, stop)
    return out


def sessions_by_track(plays: Iterable[tuple[int, int, float, float]], gap_s: float = SESSION_GAP_S) -> dict[int, int]:
    """{track id: how many sessions it was played in}."""
    plays = list(plays)
    index = session_index(plays, gap_s)
    seen: dict[int, set[int]] = defaultdict(set)
    for play_id, track_id, _start, _stop in plays:
        seen[track_id].add(index[play_id])
    return {track_id: len(found) for track_id, found in seen.items()}


# --- the report -------------------------------------------------------------

_DAY_S = 86_400.0


def _days_ago(now: datetime, days: int) -> float:
    return _julian(now - timedelta(days=days))


def _julian(moment: datetime) -> float:
    return moment.timestamp() / _DAY_S + 2440587.5


def _scope(session: Session, q: str) -> list[int]:
    playable = set(search.ids(session, PLAYABLE_QUERY))
    if q.strip():
        playable &= set(search._within_ids(session, q))
    return sorted(playable)


def _cell_out(cell_counts, cell_plays, core, gaps, key_of) -> list[dict]:
    cells = set(cell_counts) | set(gaps)
    out = []
    for cell in sorted(cells, key=str):
        row, col = key_of(cell)
        item = {"row": row, "col": col, "count": cell_counts.get(cell, 0), "plays": cell_plays.get(cell, 0),
                "core": cell in core}
        if cell in gaps:
            near = gaps[cell]
            item["gap"] = {"row": key_of(near)[0], "col": key_of(near)[1], "count": cell_counts.get(near, 0)}
        out.append(item)
    return out


def _map(counts: Counter, plays: Counter, rows: list, cols: list, neighbours) -> dict:
    # Only the cells that can be a gap or a neighbour set the thresholds (the energy map's «no energy» column cannot).
    grid = [(row, col) for row in rows for col in cols if neighbours((row, col))]
    busy, thin = thresholds(counts.get(cell, 0) for cell in grid)
    core = core_cells({cell: n for cell, n in plays.items() if counts.get(cell, 0) > 0})
    gaps = gap_rule(counts, grid, neighbours, core, busy, thin)
    return {"busy": busy, "thin": thin, "cells": _cell_out(counts, plays, core, gaps, lambda cell: cell)}


def collection_gaps(session: Session, q: str = "", now: datetime | None = None) -> dict:
    started = time.perf_counter()
    now = now or datetime.now(UTC)
    track_ids = _scope(session, q)
    from .artist_intelligence import confirmed_substyles

    rows = session.exec(
        select(Track.id, search._bpm_col(), search._key_col(), TrackDJProfile.energy, TrackDJProfile.psy_substyle,
               Track.artist_normalized)
        .join(TrackDJProfile, TrackDJProfile.track_id == Track.id, isouter=True)
        .where(ids_in(Track.id, track_ids))
    ).all()
    by_artist = confirmed_substyles(session)
    jd = func.julianday(PlayEvent.played_at)
    recent_plays = Counter(dict(session.exec(
        select(PlayEvent.track_id, func.count()).where(ids_in(PlayEvent.track_id, track_ids),
                                                       jd >= _days_ago(now, PLAYED_DAYS))
        .group_by(PlayEvent.track_id)).all()))

    bands = tempo_bands()
    key_counts: Counter = Counter()
    key_plays: Counter = Counter()
    energy_counts: Counter = Counter()
    energy_plays: Counter = Counter()
    no_key = no_tempo = no_substyle = other_substyle = 0
    for track_id, bpm, key, energy, own, artist in rows:
        plays = recent_plays.get(track_id, 0)
        band = tempo_band(bpm)
        if key is None:
            no_key += 1
        if band is None:
            no_tempo += 1
        if key is not None and band is not None:
            key_counts[(key, band)] += 1
            key_plays[(key, band)] += plays
        # As the search's `substyle:` reads it: the track's own value when it is not empty (blanks included),
        # else its artist's confirmed genre.
        substyle = own if own else by_artist.get(artist or "")
        landed = substyle_rows(substyle)
        if not substyle:
            no_substyle += 1
        elif not landed:
            other_substyle += 1
        for row in landed:
            energy_counts[(row, energy_band(energy))] += 1
            energy_plays[(row, energy_band(energy))] += plays

    def key_neighbours(cell):
        # Harmonic neighbours at the same tempo (a few BPM are a pitch-fader move, a key is not), one step round the
        # wheel on the same ring: psytrance is nearly all minor, and with the relative key every busy minor cell made
        # its major twin a gap (20 of 28 on the owner's backup).
        code, band = cell
        return [(other, band) for other in camelot_neighbours(code)[:2]]

    def energy_neighbours(cell):
        substyle, band = cell
        if band == NO_ENERGY:
            return []
        return [(substyle, band + step) for step in (-1, 1) if band + step in ENERGY_BANDS]

    shown_substyles = [s for s in SUBSTYLES if any(cell[0] == s for cell in energy_counts)]
    return {
        "total": len(track_ids),
        "query": PLAYABLE_QUERY,
        "key_map": {
            "rows": [{"id": code, "term": f"key:{code}"} for code in ALL_CAMELOT],
            "cols": bands,
            "no_key": no_key,
            "no_tempo": no_tempo,
            **_map(key_counts, key_plays, list(ALL_CAMELOT), [band["id"] for band in bands], key_neighbours),
        },
        "energy_map": {
            "rows": [{"id": s, "term": substyle_term(s)} for s in shown_substyles],
            "cols": [{"id": band, "term": energy_term(band)} for band in (*ENERGY_BANDS, NO_ENERGY)],
            "no_substyle": no_substyle,
            "other_substyle": other_substyle,
            **_map(energy_counts, energy_plays, shown_substyles, [*ENERGY_BANDS, NO_ENERGY], energy_neighbours),
        },
        "played_days": PLAYED_DAYS,
        "gems": _gems(session, q, now),
        "most_played": _most_played(session, set(track_ids), now),
        "elapsed_ms": round((time.perf_counter() - started) * 1000, 1),
    }


def _named(session: Session, tracks: list[Track]) -> dict[int, dict]:
    from .canonical_library import overlay

    rows = overlay([track.model_dump(mode="json") for track in tracks], session)
    return {row["id"]: row for row in rows}


def _brief(row: dict, profile: TrackDJProfile | None) -> dict:
    # An untagged file is named by its file name, as the Library's table names it.
    return {"id": row["id"], "artist": row.get("artist"), "title": row.get("title") or row.get("file_name"),
            "status": profile.personal_status if profile else None, "play_count": row.get("play_count") or 0,
            "last_played_at": row.get("last_played_at")}


def gem_order(status: str | None, play_count: int, last_played_jd: float | None, track_id: int) -> tuple:
    """Banger first, then the ones played most before, then the longest unplayed (never played last), then id."""
    return (0 if status == "weapon" else 1, -play_count, math.inf if last_played_jd is None else last_played_jd, track_id)


def _gems(session: Session, q: str, now: datetime) -> dict:
    # GEM_QUERY's tracks, with its `not_recent:` days counted from `now` (the search counts from the clock; the two
    # agree whenever `now` is the present, as it is for the route).
    scope = set(search.ids(session, GEM_SCOPE))
    if q.strip():
        scope &= set(search._within_ids(session, q))
    cutoff = _days_ago(now, GEM_DAYS)
    rows = [row for row in session.exec(
        select(Track.id, TrackDJProfile.personal_status, Track.play_count, func.julianday(Track.last_played_at))
        .join(TrackDJProfile, TrackDJProfile.track_id == Track.id).where(ids_in(Track.id, scope))
    ).all() if row[3] is None or row[3] < cutoff]
    found = {row[0] for row in rows}
    ranked = sorted(rows, key=lambda r: gem_order(r[1], r[2] or 0, r[3], r[0]))[:GEM_LIMIT]
    return {"total": len(found), "days": GEM_DAYS, "query": GEM_QUERY, "tracks": _tracks(session, [r[0] for r in ranked])}


def _tracks(session: Session, ids: list[int], extra: dict[int, dict] | None = None) -> list[dict]:
    if not ids:
        return []
    tracks = {t.id: t for t in session.exec(select(Track).where(ids_in(Track.id, ids))).all()}
    profiles = {p.track_id: p for p in session.exec(select(TrackDJProfile).where(ids_in(TrackDJProfile.track_id, ids))).all()}
    named = _named(session, [tracks[i] for i in ids if i in tracks])
    return [{**_brief(named[i], profiles.get(i)), **(extra or {}).get(i, {})} for i in ids if i in named]


def _seconds(moment: datetime) -> float:
    """A stored time in seconds since 1970. Stored times are UTC without an offset. Not through SQLite's julianday:
    a day count near 2.46e6 turned into seconds is off by about 3e-5 s, which split a break of exactly 30 minutes."""
    return (moment if moment.tzinfo else moment.replace(tzinfo=UTC)).timestamp()


def _most_played(session: Session, scope: set[int], now: datetime) -> dict:
    rows = session.exec(
        select(PlayEvent.id, PlayEvent.track_id, PlayEvent.played_at, PlayEvent.ended_at, PlayEvent.played_seconds)
        .where(func.julianday(PlayEvent.played_at) >= _days_ago(now, RECENT_DAYS))).all()
    plays = []
    for pid, tid, played_at, ended_at, played_seconds in rows:
        if played_at is None:
            continue
        start = _seconds(played_at)
        plays.append((pid, tid, start, _seconds(ended_at) if ended_at else start + (played_seconds or 0)))
    sessions = sessions_by_track(plays)
    counts = Counter(tid for _pid, tid, _s, _e in plays)
    chosen = sorted((tid for tid, n in sessions.items() if n >= MOST_PLAYED_MIN_SESSIONS and tid in scope),
                    key=lambda tid: (-sessions[tid], -counts[tid], tid))
    extra = {tid: {"sessions": sessions[tid], "recent_plays": counts[tid]} for tid in chosen}
    return {"total": len(chosen), "days": RECENT_DAYS, "min_sessions": MOST_PLAYED_MIN_SESSIONS,
            "tracks": _tracks(session, chosen[:MOST_PLAYED_LIMIT], extra)}
