"""«Στατιστικά DJ»: what the play history says about the DJ's own playing. Read-only.

It reads `play_events` (only the plays a deck recorded: `deck` set; rows logged without a deck, such as a whole
set marked as played at one moment, carry no real time and are counted apart), the tracks they name, their DJ profiles
and their artists' confirmed genres. Nothing here writes.

Sessions follow the history page's rule (`groupSessions` in `frontend/src/lib/playHistory.ts`, its twin): plays
ascending by (start, id), a new session when a play starts more than 30 minutes after the running maximum end. Both
sides read `backend/tests/fixtures/twins/play_sessions.json`, where a play's end is `ended_at`, else its start plus
`played_seconds` (`play_end`). The statistics feed that rule the end of what was heard instead (`heard_end`: at most
start plus `played_seconds`), because `ended_at` is the last moment the track was heard, which after a deck was paused
for hours lies hours later: on the owner's history 39 plays did so and «Ώρες στα decks» read 79 h for 56 h heard. So a
deck paused for over 30 minutes ends a session here and not on the history page, and the hours, the session lengths,
the BPM curve and the energy positions count no pause.

Times are read through SQLite's `julianday`, since stored `played_at` text mixes ' ' and 'T…Z' forms.
"""
from __future__ import annotations

import math
import statistics
import time
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, tzinfo

from sqlalchemy import text
from sqlmodel import Session, select

from ..models import Track, TrackDJProfile
from .musical_key import to_camelot
from .recommender import shown_key
from .taste_profile import band_of
from .tempo import effective_bpm

SESSION_GAP_S = 30 * 60
PERIODS = {"30": 30, "365": 365, "all": None}
TOP_N = 15
PAIRS_N = 15
# The BPM curve: minutes are read at their middle, up to six hours into a session.
CURVE_MAX_MINUTES = 360
# A tempo under this is taken as a half-time reading and doubled for the curve (downtempo is not in the library).
CURVE_FOLD_BELOW = 95.0
# BPM jumps are counted in bins of JUMP_STEP BPM, the tails gathered at ±JUMP_CLIP (a hi-tech set moves in wide
# steps: on the owner's history half of all moves were 5 BPM or more).
JUMP_STEP = 2
# A move the deck's default ±8% pitch fader can match.
PITCH_RANGE = 0.08
JUMP_CLIP = 20
POSITION_BINS = 10
KEY_STEPS = ("same", "adjacent", "relative", "other", "unknown")
_UNIX_JD = 2440587.5


@dataclass(frozen=True)
class Play:
    id: int
    track_id: int
    start: float  # unix seconds
    end: float


def play_end(start: float, ended: float | None, seconds: float | None) -> float:
    """A play's end: its recorded end, else its start plus the seconds heard (the history page's `playEndMs`)."""
    if ended is not None:
        return ended
    return start + (seconds or 0.0)


def heard_end(start: float, ended: float | None, seconds: float | None) -> float:
    """The end of what was heard: the recorded end, but never later than the start plus the seconds heard (a pause
    keeps `ended_at` running on)."""
    end = play_end(start, ended, seconds)
    return min(end, start + seconds) if seconds is not None else end


def group_sessions(plays: list[Play], gap_s: float = SESSION_GAP_S) -> list[list[Play]]:
    """Plays in sessions, oldest first: a new session when a play starts more than `gap_s` after the running maximum
    end of the session so far (two decks overlap). The twin of `groupSessions` (which lists sessions newest first)."""
    sessions: list[list[Play]] = []
    end = 0.0
    for play in sorted(plays, key=lambda p: (p.start, p.id)):
        if not sessions or play.start > end + gap_s:
            sessions.append([])
            end = play.start
        sessions[-1].append(play)
        end = max(end, play.end)
    return sessions


def session_span(session: list[Play]) -> tuple[float, float]:
    return session[0].start, max(p.end for p in session)


def key_step(a: str | None, b: str | None) -> str:
    """One Camelot move: "same" key, "adjacent" (one step round the wheel, same letter), "relative" (same number, the
    other letter), "other", or "unknown" when either key is missing or unreadable."""
    ca, cb = to_camelot(a), to_camelot(b)
    if not ca or not cb:
        return "unknown"
    na, la = int(ca[:-1]), ca[-1]
    nb, lb = int(cb[:-1]), cb[-1]
    if ca == cb:
        return "same"
    if la == lb and (na - nb) % 12 in (1, 11):
        return "adjacent"
    if na == nb:
        return "relative"
    return "other"


def folded_jump(a: float | None, b: float | None) -> float | None:
    """B's tempo minus A's. B is taken at half or double when that lands within the pitch range of A (a half-time
    reading: 71 after 142 is no jump); any other ratio (a 3:4 jump, 146 -> 200) stays the far jump it is. None when
    either tempo is missing."""
    if not a or not b or a <= 0 or b <= 0:
        return None
    heard = b
    for folded in (b / 2, b * 2):
        if abs(folded - a) <= PITCH_RANGE * a and abs(folded - a) < abs(heard - a):
            heard = folded
    return heard - a


def jump_bin(delta: float) -> int:
    """The histogram's bin for a jump: the nearest multiple of JUMP_STEP (halves away from zero), tails at
    ±JUMP_CLIP."""
    steps = math.floor(abs(delta) / JUMP_STEP + 0.5)
    return int(math.copysign(min(JUMP_CLIP, steps * JUMP_STEP), delta)) if steps else 0


def curve_bpm(bpm: float | None) -> float | None:
    if not bpm or bpm <= 0:
        return None
    while bpm < CURVE_FOLD_BELOW:
        bpm *= 2
    return bpm


def on_air(session: list[Play], at: float) -> Play | None:
    """The play heard at `at`: of those that cover it, the one that started last (the deck mixed in)."""
    best = None
    for play in session:
        if play.start <= at <= play.end and (best is None or (play.start, play.id) > (best.start, best.id)):
            best = play
    return best


def _quartiles(values: list[float]) -> tuple[float, float, float]:
    if len(values) == 1:
        return values[0], values[0], values[0]
    q = statistics.quantiles(values, n=4, method="inclusive")
    return q[0], statistics.median(values), q[2]


def bpm_curve(sessions: list[list[Play]], bpm_of: dict[int, float | None]) -> list[dict]:
    """Per minute of session: the median BPM heard across sessions, its quartiles and how many sessions reached it."""
    per_minute: dict[int, list[float]] = defaultdict(list)
    for session in sessions:
        start, end = session_span(session)
        minutes = min(CURVE_MAX_MINUTES, int((end - start) // 60) + 1)
        for minute in range(minutes):
            play = on_air(session, start + minute * 60 + 30)
            bpm = curve_bpm(bpm_of.get(play.track_id)) if play else None
            if bpm:
                per_minute[minute].append(bpm)
    points = []
    for minute in sorted(per_minute):
        values = per_minute[minute]
        low, mid, high = _quartiles(values)
        points.append({"minute": minute, "median": round(mid, 2), "low": round(low, 2), "high": round(high, 2),
                       "sessions": len(values)})
    return points


def energy_by_position(sessions: list[list[Play]], band_of_track: dict[int, int | None]) -> list[list[int]]:
    """For each tenth of a session's span: how many plays started there in each energy band (index 0 = no rating,
    1-5 the bands). Sessions of fewer than three plays say nothing about a position and are left out."""
    bins = [[0] * 6 for _ in range(POSITION_BINS)]
    for session in sessions:
        if len(session) < 3:
            continue
        start, end = session_span(session)
        span = end - start
        if span <= 0:
            continue
        for play in session:
            index = min(POSITION_BINS - 1, int((play.start - start) / span * POSITION_BINS))
            bins[index][band_of_track.get(play.track_id) or 0] += 1
    return bins


def transitions(sessions: list[list[Play]]) -> list[tuple[int, int]]:
    """Consecutive plays inside each session, by start: (track before, track after); a track followed by itself
    (loaded again) is no move."""
    moves = []
    for session in sessions:
        for a, b in zip(session, session[1:]):
            if a.track_id != b.track_id:
                moves.append((a.track_id, b.track_id))
    return moves


def _read_plays(session: Session) -> tuple[list[Play], int]:
    rows = session.connection().execute(text(
        "SELECT id, track_id, julianday(played_at), julianday(ended_at), played_seconds, deck FROM play_events"
    )).all()
    plays, without_deck = [], 0
    for play_id, track_id, start_jd, end_jd, seconds, deck in rows:
        if not deck or start_jd is None:
            without_deck += 1
            continue
        # Rounded to the millisecond, as the frontend twin's times are: julianday's float puts an end and a start
        # exactly 30 minutes apart a hair over the gap.
        start = round((start_jd - _UNIX_JD) * 86400, 3)
        end = round((end_jd - _UNIX_JD) * 86400, 3) if end_jd is not None else None
        plays.append(Play(play_id, track_id, start, max(start, heard_end(start, end, seconds))))
    return plays, without_deck


def _month(ts: float, tz: tzinfo | None) -> str:
    moment = datetime.fromtimestamp(ts, tz) if tz is not None else datetime.fromtimestamp(ts).astimezone()
    return f"{moment.year:04d}-{moment.month:02d}"


def _months_between(first: str, last: str) -> list[str]:
    year, month = map(int, first.split("-"))
    out = []
    while f"{year:04d}-{month:02d}" <= last:
        out.append(f"{year:04d}-{month:02d}")
        month += 1
        if month > 12:
            year, month = year + 1, 1
    return out


def compute(session: Session, now: float | None = None, tz: tzinfo | None = None) -> dict:
    """The whole statistics payload. `now` (unix seconds) and `tz` (for the months) default to the clock and the
    machine's own zone."""
    from .artist_intelligence import PLACEHOLDER_ARTISTS, confirmed_substyles
    from .canonical_library import overlay
    from .names_show import UNKNOWN_ARTIST

    # Placeholder credits never rank as artists: the one list, by its shown names (its act keys are no shown name).
    placeholders = {k for k in PLACEHOLDER_ARTISTS if not k.startswith("act:")} | {"", UNKNOWN_ARTIST.casefold()}

    now = time.time() if now is None else now
    plays, without_deck = _read_plays(session)
    track_ids = sorted({p.track_id for p in plays})
    tracks = {t.id: t for t in session.exec(select(Track).where(Track.id.in_(track_ids))).all()} if track_ids else {}
    plays = [p for p in plays if p.track_id in tracks]
    profiles = {p.track_id: p for p in session.exec(
        select(TrackDJProfile).where(TrackDJProfile.track_id.in_(track_ids))).all()} if track_ids else {}
    shown = {row["id"]: row for row in overlay([t.model_dump(mode="json") for t in tracks.values()], session)}
    artist_genre = confirmed_substyles(session, {t.artist_normalized for t in tracks.values() if t.artist_normalized})

    bpm_of: dict[int, float | None] = {}
    key_of: dict[int, str | None] = {}
    band: dict[int, int | None] = {}
    substyle: dict[int, str | None] = {}
    for tid, track in tracks.items():
        bpm_of[tid] = effective_bpm(track)
        key_of[tid] = to_camelot(shown_key(track).key)
        prof = profiles.get(tid)
        band[tid] = band_of("energy", prof.energy) if prof else None
        substyle[tid] = (prof.psy_substyle if prof and prof.psy_substyle else None) \
            or artist_genre.get(track.artist_normalized or "")

    sessions = group_sessions(plays)

    # Hours and sessions by month (a session counts in the month it started).
    by_month: dict[str, dict] = {}
    for s in sessions:
        start, end = session_span(s)
        month = by_month.setdefault(_month(start, tz), {"sessions": 0, "seconds": 0.0, "plays": 0})
        month["sessions"] += 1
        month["seconds"] += end - start
        month["plays"] += len(s)
    months = []
    if by_month:
        for key in _months_between(min(by_month), max(max(by_month), _month(now, tz))):
            entry = by_month.get(key, {"sessions": 0, "seconds": 0.0, "plays": 0})
            months.append({"month": key, "sessions": entry["sessions"], "hours": round(entry["seconds"] / 3600, 2),
                           "plays": entry["plays"]})

    spans = [session_span(s)[1] - session_span(s)[0] for s in sessions]

    def name(tid: int) -> dict:
        row = shown.get(tid, {})
        return {"id": tid, "artist": row.get("artist") or "", "title": row.get("title") or ""}

    top = {}
    for period, days in PERIODS.items():
        inside = [p for p in plays if days is None or p.start >= now - days * 86400]
        per_track = Counter(p.track_id for p in inside)
        per_artist: Counter[str] = Counter()
        artist_label: dict[str, str] = {}
        per_style: Counter[str] = Counter()
        for p in inside:
            artist = (shown.get(p.track_id, {}).get("artist") or "").strip()
            if artist.casefold() not in placeholders:
                per_artist[artist.casefold()] += 1
                artist_label.setdefault(artist.casefold(), artist)
            per_style[substyle.get(p.track_id) or ""] += 1
        top[period] = {
            "plays": len(inside),
            "tracks": [{**name(tid), "plays": n} for tid, n in
                       sorted(per_track.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_N]],
            "artists": [{"artist": artist_label[key], "plays": n} for key, n in
                        sorted(per_artist.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_N]],
            "substyles": [{"substyle": key or None, "plays": n} for key, n in
                          sorted(per_style.items(), key=lambda kv: (-kv[1], kv[0]))],
        }

    moves = transitions(sessions)
    steps = Counter(key_step(key_of.get(a), key_of.get(b)) for a, b in moves)
    jumps: Counter[int] = Counter()
    unknown_jumps = 0
    abs_jumps = []
    in_range = 0
    for a, b in moves:
        delta = folded_jump(bpm_of.get(a), bpm_of.get(b))
        if delta is None:
            unknown_jumps += 1
            continue
        jumps[jump_bin(delta)] += 1
        abs_jumps.append(abs(delta))
        in_range += abs(delta) <= PITCH_RANGE * bpm_of[a]
    pairs = Counter(moves)
    top_pairs = [{"from": name(a), "to": name(b), "count": n}
                 for (a, b), n in sorted(pairs.items(), key=lambda kv: (-kv[1], kv[0]))[:PAIRS_N] if n >= 2]

    return {
        "totals": {
            "plays": len(plays),
            "without_deck": without_deck,
            "sessions": len(sessions),
            "hours": round(sum(spans) / 3600, 2),
            "longest_minutes": round(max(spans) / 60, 1) if spans else None,
            "median_minutes": round(statistics.median(spans) / 60, 1) if spans else None,
            "tracks": len({p.track_id for p in plays}),
            "first": min((p.start for p in plays), default=None),
            "last": max((p.start for p in plays), default=None),
        },
        "months": months,
        "top": top,
        "bpm_curve": bpm_curve(sessions, bpm_of),
        "key_steps": {step: steps.get(step, 0) for step in KEY_STEPS},
        "bpm_jumps": {
            "bins": [{"delta": d, "count": jumps.get(d, 0)} for d in range(-JUMP_CLIP, JUMP_CLIP + 1, JUMP_STEP)],
            "step": JUMP_STEP,
            "clip": JUMP_CLIP,
            "unknown": unknown_jumps,
            "in_pitch_range": in_range,
            "median_abs": round(statistics.median(abs_jumps), 2) if abs_jumps else None,
        },
        "energy_by_position": energy_by_position(sessions, band),
        "pairs": top_pairs,
    }
