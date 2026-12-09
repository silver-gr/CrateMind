"""«Αυτόματο set»: a planner that orders a whole set from a start track.

Every transition is scored by the transparent recommender itself (`recommender._score` plus the newest pair
note, the rule `recommender.recommend` uses), never by weights of its own. The planner adds only:

- the energy arc: each position's target band (DJ bands, `taste_profile.band_of`) is handed to the recommender
  as its `target_energy`, so the arc is the recommender's own energy term (+8 on the band, +5 one band away, +1
  two, -3 further; nothing for a track without an energy rating);
- hard limits: the BPM corridor around the start (and end) track, one step at most `STEP_LIMIT` apart at the
  tempo the two mix at (`recommender.fold_bpm`), no artist twice in a row, no track or duplicate copy twice, and
  the exclusions the DJ chose;
- a beam search over those edges, deterministic for one input (ties go to the lower track id).

The search scores only the candidates that can still win: a cheap upper bound of the recommender's score
(`_bounds`, NumPy over the whole library) orders them, and exact scoring stops once the bound falls under the
k-th best exact score. A bound below an exact score would make the plan differ from a full search, so the plan
counts such misses (`bound_misses`; the tests and the measurement expect 0).

Read-only: nothing here writes. `api/set_plan.py` serves the plan and saves an accepted one as a new set.
"""
from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Optional

import numpy as np
from sqlmodel import Session, select

from ..models import ArtistProfile, PlayEvent, SetTrack, Track, TrackDJProfile, TrackPairNote
from . import recommender as rec
from .taste_profile import BAND_VALUES, band_of, band_value

# The arcs, as (share of the set, energy band) points; the band between two points is interpolated and rounded.
# "steady" holds the start track's band (else «ροή», 3). Ids are stored in `sets.target_energy_arc`.
ARC_POINTS: dict[str, tuple[tuple[float, float], ...]] = {
    "journey": ((0.0, 2), (0.6, 5), (0.85, 5), (1.0, 3)),  # «Ζέσταμα → κορύφωση → κλείσιμο»
    "rising": ((0.0, 2), (1.0, 5)),                         # «Ανοδική»
    "peak_first": ((0.0, 5), (0.75, 5), (1.0, 4)),          # «Κορύφωση από την αρχή»
}
ARCS = ("journey", "steady", "rising", "peak_first")
STEADY_DEFAULT_BAND = 3

# One step's tempo limit, the recommender's own "reachable" edge (bpm_fit scores 0 at 4%).
STEP_LIMIT = 0.04
# A track without a duration counts as this long in a set measured in minutes.
FALLBACK_SECONDS = 420.0
MAX_TRACKS = 80
MAX_MINUTES = 600
RECENT_DAYS = 30  # the recommender's own "played recently" window (build_context's default)
_ENERGY_BANDS = len(BAND_VALUES["energy"])


class PlanError(ValueError):
    """A plan that cannot be made, with the owner's Greek reason."""


@dataclass(frozen=True)
class PlanOptions:
    start_track_id: int
    end_track_id: Optional[int] = None
    minutes: Optional[int] = None
    track_count: Optional[int] = None
    arc: str = "journey"
    bpm_drift: Optional[float] = 4.0  # BPM either side of the start (and end) tempo; None for no corridor
    exclude_played_days: Optional[int] = None
    exclude_in_sets: bool = False
    approved_only: bool = False
    energy_rated_only: bool = False
    beam_width: int = 8


def arc_band(arc: str, share: float, start_band: Optional[int] = None) -> int:
    """The target energy band (1-5) at this share (0..1) of the set."""
    if arc == "steady":
        return start_band or STEADY_DEFAULT_BAND
    points = ARC_POINTS[arc]
    share = min(1.0, max(0.0, share))
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        if share <= x1:
            value = y0 + (y1 - y0) * ((share - x0) / (x1 - x0) if x1 > x0 else 1.0)
            return max(1, min(_ENERGY_BANDS, int(math.floor(value + 0.5))))
    return int(points[-1][1])


# --- the library, read once ---------------------------------------------------

@dataclass
class _Library:
    tracks: list[Track]
    profiles: list[Optional[TrackDJProfile]]
    styles: list[Optional[str]]
    index: dict[int, int]
    bpm: np.ndarray          # NaN: none
    cam: np.ndarray          # 0..23, -1: none
    style_ix: np.ndarray     # index into STYLES, -1: none
    eband: np.ndarray        # 1..5, 0: none
    status_pts: np.ndarray
    bridge: np.ndarray       # bool: recommender.bridge_role
    eligible: np.ndarray     # bool: may be placed in the plan (status, exclusions, has a BPM)
    artist: list[str]
    seconds: np.ndarray
    siblings: dict[int, set[int]]  # index -> indexes of its open duplicate copies
    notes: dict[tuple[int, int], TrackPairNote]
    recent: set[int]
    artist_masks: dict[str, np.ndarray] = field(default_factory=dict)


_CAMELOT = [f"{n}{letter}" for n in range(1, 13) for letter in "ab"]
_CAM_INDEX = {code: i for i, code in enumerate(_CAMELOT)}
_STYLES = list(rec.STYLE_RUNG)
_STYLE_INDEX = {name: i for i, name in enumerate(_STYLES)}
# The recommender's own tables, read by calling it: key fit by Camelot pair, style fit by style pair, energy
# fit by (candidate band, target band).
_KEY = np.array([[rec.key_fit(a, b)[0] for b in _CAMELOT] for a in _CAMELOT])
_STYLE = np.array([[rec.style_fit(a, b)[0] for b in _STYLES] for a in _STYLES])
_ENERGY = np.array([[rec.energy_fit(c or None, t or None)[0] for t in range(_ENERGY_BANDS + 1)]
                    for c in range(_ENERGY_BANDS + 1)])


def _status_points(status: str) -> float:
    """The recommender's status prior, read from `_score` itself: an empty context scores nothing else."""
    return rec._score(Track(id=-1, absolute_path="", file_name=""), TrackDJProfile(track_id=-1, personal_status=status),
                      rec.Context())[0]


def _load(session: Session, opts: PlanOptions) -> _Library:
    rows = session.exec(
        select(Track, TrackDJProfile, ArtistProfile.primary_subgenre)
        .join(TrackDJProfile, TrackDJProfile.track_id == Track.id, isouter=True)
        .join(ArtistProfile, ArtistProfile.normalized_name == Track.artist_normalized, isouter=True)
        .where(Track.missing == False)  # noqa: E712
        .order_by(Track.id)
    ).all()
    tracks = [t for t, _, _ in rows]
    profiles = [p for _, p, _ in rows]
    styles = [rec.track_style(t, p, g) for t, p, g in rows]
    index = {t.id: i for i, t in enumerate(tracks)}
    status_cache: dict[str, float] = {}

    def pts(status: str) -> float:
        if status not in status_cache:
            status_cache[status] = _status_points(status)
        return status_cache[status]

    excluded: set[int] = set()
    if opts.exclude_played_days:
        cutoff = datetime.now(UTC) - timedelta(days=opts.exclude_played_days)
        excluded |= set(session.exec(select(PlayEvent.track_id).where(PlayEvent.played_at >= cutoff)).all())
    if opts.exclude_in_sets:
        excluded |= set(session.exec(select(SetTrack.track_id)).all())
    recent_cutoff = datetime.now(UTC) - timedelta(days=RECENT_DAYS)
    recent = set(session.exec(select(PlayEvent.track_id).where(PlayEvent.played_at >= recent_cutoff)).all())

    bpm = np.full(len(tracks), np.nan)
    cam = np.full(len(tracks), -1, dtype=np.int64)
    style_ix = np.full(len(tracks), -1, dtype=np.int64)
    eband = np.zeros(len(tracks), dtype=np.int64)
    status_pts = np.zeros(len(tracks))
    bridge = np.zeros(len(tracks), dtype=bool)
    eligible = np.zeros(len(tracks), dtype=bool)
    seconds = np.full(len(tracks), FALLBACK_SECONDS)
    for i, (track, prof) in enumerate(zip(tracks, profiles)):
        value = rec.effective_bpm(track)
        if value and value > 0:
            bpm[i] = value
        code = rec.to_camelot(rec.effective_key(track))
        if code in _CAM_INDEX:
            cam[i] = _CAM_INDEX[code]
        if styles[i] in _STYLE_INDEX:
            style_ix[i] = _STYLE_INDEX[styles[i]]
        eband[i] = band_of("energy", prof.energy if prof else None) or 0
        status = prof.personal_status if prof else "unknown"
        status_pts[i] = pts(status)
        bridge[i] = rec.bridge_role(prof, True)
        if track.duration and track.duration > 0:
            seconds[i] = float(track.duration)
        eligible[i] = (
            status not in ("retired", "avoid")
            and (not opts.approved_only or status in ("approved", "weapon"))
            and (not opts.energy_rated_only or eband[i] > 0)
            and not math.isnan(bpm[i])
            and track.id not in excluded
        )

    siblings: dict[int, set[int]] = {}
    groups = rec.duplicate_groups(session)
    members: dict[int, set[int]] = {}
    for track_id, ids in groups.items():
        if track_id in index:
            for group in ids:
                members.setdefault(group, set()).add(index[track_id])
    for group_members in members.values():
        for i in group_members:
            siblings.setdefault(i, set()).update(group_members - {i})

    notes: dict[tuple[int, int], TrackPairNote] = {}
    for note in session.exec(select(TrackPairNote)).all():
        key = (note.from_track_id, note.to_track_id)
        if key not in notes or note.id > notes[key].id:  # the newest note per ordered pair, as recommend()
            notes[key] = note

    return _Library(tracks, profiles, styles, index, bpm, cam, style_ix, eband, status_pts, bridge, eligible,
                    [t.artist_normalized or "" for t in tracks], seconds, siblings, notes, recent)


# --- one transition -------------------------------------------------------------

def _context(lib: _Library, prev: int, target_band: int, end: Optional[int]) -> rec.Context:
    a = lib.tracks[prev]
    b = lib.tracks[end] if end is not None else None
    return rec.Context(
        previous_key=rec.effective_key(a), previous_bpm=rec.effective_bpm(a),
        next_key=rec.effective_key(b) if b else None, next_bpm=rec.effective_bpm(b) if b else None,
        after_track_id=a.id, before_track_id=b.id if b else None,
        target_energy=band_value("energy", target_band), need_bridge=b is not None,
        recently_played_ids=lib.recent,
        previous_style=lib.styles[prev], next_style=lib.styles[end] if b else None,
        previous_key_weight=rec.key_weight(a), next_key_weight=rec.key_weight(b) if b else 1.0,
        dj=True, previous_profile=lib.profiles[prev], next_profile=lib.profiles[end] if b else None,
    )


def _bpm_fit_all(cand: np.ndarray, target: float) -> np.ndarray:
    """`recommender.bpm_fit` over an array of candidate tempos (0 for NaN), half/double fold included."""
    if not target or target <= 0:
        return np.zeros_like(cand)
    heard = _fold_all(cand, target)
    d = np.abs(heard - target) / target
    score = 10.0 * np.maximum(-0.4, 1.0 - d / 0.04)
    score = score - np.where(heard != cand, rec.HALF_DOUBLE_PENALTY, 0.0)
    return np.where(np.isnan(cand), 0.0, score)


def _fold_all(cand: np.ndarray, target: float) -> np.ndarray:
    """`recommender.fold_bpm` over an array."""
    half, double = cand / 2, cand * 2
    return np.where(np.abs(half - target) / target <= 0.04, half,
                    np.where(np.abs(double - target) / target <= 0.04, double, cand))


def _bounds(lib: _Library, ctx: rec.Context, prev: int, target_band: int, end: Optional[int]) -> np.ndarray:
    """An upper bound of `recommender._score` plus pair notes, for every track. Every term `_score` can only
    lower (key trust and «υφή», darkness, recent plays, weirdness) is taken at its best."""
    cand = lib.bpm
    if end is not None and ctx.target_bpm is None and ctx.previous_bpm and ctx.next_bpm:
        mid = (ctx.previous_bpm + rec.fold_bpm(ctx.next_bpm, ctx.previous_bpm)) / 2
        ub = 1.5 * _bpm_fit_all(cand, mid)
    else:
        ub = _bpm_fit_all(cand, ctx.target_bpm or ctx.previous_bpm or ctx.next_bpm)
    legs = [(prev, False)] + ([(end, True)] if end is not None else [])
    for other, into in legs:
        o_cam, o_style = lib.cam[other], lib.style_ix[other]
        if o_cam >= 0:
            row = _KEY[:, o_cam] if into else _KEY[o_cam, :]
            ub = ub + np.where(lib.cam >= 0, np.maximum(row[np.maximum(lib.cam, 0)], 0.0), 0.0)
        if o_style >= 0:
            row = _STYLE[:, o_style] if into else _STYLE[o_style, :]
            ub = ub + np.where(lib.style_ix >= 0, row[np.maximum(lib.style_ix, 0)], 0.0)
    ub = ub + _ENERGY[lib.eband, target_band] + lib.status_pts
    if end is not None:
        ub = ub + np.where(lib.bridge, rec.BRIDGE_ROLE_BONUS, 0.0)
    a_id = lib.tracks[prev].id
    b_id = lib.tracks[end].id if end is not None else None
    for (f, t), note in lib.notes.items():
        delta = max(0.0, rec._note_delta(note))
        if f == a_id and t in lib.index:
            ub[lib.index[t]] += delta
        if b_id is not None and t == b_id and f in lib.index:
            ub[lib.index[f]] += delta
    return ub


def _exact(lib: _Library, ctx: rec.Context, i: int) -> tuple[float, list[str], Optional[int]]:
    """The recommender's score, reasons and match for track `i` after A (and into B), pair notes included."""
    score, reasons, match, _ = rec._score(lib.tracks[i], lib.profiles[i], ctx, lib.styles[i])
    reasons = list(reasons)
    tid = lib.tracks[i].id
    note_a = lib.notes.get((ctx.after_track_id, tid))
    if note_a is not None:
        delta = rec._note_delta(note_a)
        score += delta
        reasons.append("+ " + rec._note_phrase(note_a, "noted A→this worked:") if delta > 0
                       else "- σημειώθηκε ότι η μετάβαση A→αυτό δεν δούλεψε")
    if ctx.before_track_id is not None:
        note_b = lib.notes.get((tid, ctx.before_track_id))
        if note_b is not None:
            delta = rec._note_delta(note_b)
            score += delta
            reasons.append("+ " + rec._note_phrase(note_b, "noted this→B worked:") if delta > 0
                           else "- σημειώθηκε ότι η μετάβαση αυτό→B δεν δούλεψε")
    return score, reasons, match


@dataclass
class _Edge:
    index: int
    score: float
    reasons: list[str]
    match: Optional[int]
    target_band: int
    into_end: bool


def _best_edges(lib: _Library, prev: int, mask: np.ndarray, target_band: int, end: Optional[int], k: int,
                stats: dict) -> list[_Edge]:
    """The k best next tracks among `mask`, by the recommender's exact score (ties: lower track id)."""
    if not mask.any():
        return []
    ctx = _context(lib, prev, target_band, end)
    with np.errstate(invalid="ignore"):
        ub = _bounds(lib, ctx, prev, target_band, end)
    idx = np.flatnonzero(mask)
    order = idx[np.lexsort((idx, -ub[idx]))]
    best: list[tuple[float, int, list[str], Optional[int]]] = []
    for i in order:
        bound = ub[i]
        if len(best) >= k and bound < best[-1][0] - 1e-9:
            break
        score, reasons, match = _exact(lib, ctx, int(i))
        stats["scored"] += 1
        if score > bound + 1e-6:
            stats["bound_misses"] += 1
        best.append((score, int(i), reasons, match))
        best.sort(key=lambda row: (-row[0], lib.tracks[row[1]].id))
        del best[k:]
    return [_Edge(i, s, r, m, target_band, end is not None) for s, i, r, m in best]


# --- the search -----------------------------------------------------------------

@dataclass
class _State:
    path: tuple[int, ...]
    edges: tuple[_Edge, ...]
    total: float
    elapsed: float
    used: frozenset[int]


def _octave(bpm: float, ref: float) -> float:
    """`bpm` halved or doubled to the octave nearest `ref` (within a factor of √2): an end track stored at half or
    double tempo bounds the corridor at the tempo it mixes at, however far that lies from the start."""
    while bpm > ref * math.sqrt(2):
        bpm /= 2
    while bpm * math.sqrt(2) < ref:
        bpm *= 2
    return bpm


def _corridor(lib: _Library, s_bpm: float, lo: float, hi: float) -> np.ndarray:
    """Tracks whose tempo, folded to the start's octave (a half-tempo track mixes as its double), is in the corridor."""
    with np.errstate(invalid="ignore"):
        heard = _fold_all(lib.bpm, s_bpm)
        return (heard >= lo - 1e-9) & (heard <= hi + 1e-9)


def _step_mask(lib: _Library, state: _State, corridor: np.ndarray) -> np.ndarray:
    """Tracks the next step may take: eligible, in the corridor, one step from the previous tempo, unused, and not
    by the previous track's artist. The step is measured against the previous track's own stored tempo, so a
    half-tempo track in the plan is followed at its folded tempo."""
    prev = state.path[-1]
    p_bpm = lib.bpm[prev]
    with np.errstate(invalid="ignore"):
        heard = _fold_all(lib.bpm, p_bpm)
        mask = lib.eligible & corridor & (np.abs(heard - p_bpm) / p_bpm <= STEP_LIMIT + 1e-9)
    if state.used:
        mask[list(state.used)] = False
    if lib.artist[prev]:
        mask &= _artist_mask(lib, prev)
    return mask


def _artist_mask(lib: _Library, prev: int) -> np.ndarray:
    """Every track not by `prev`'s artist (built once per artist)."""
    name = lib.artist[prev]
    if name not in lib.artist_masks:
        lib.artist_masks[name] = np.array([a != name for a in lib.artist], dtype=bool)
    return lib.artist_masks[name]


def _reaches_end(lib: _Library, end: int) -> np.ndarray:
    """Tracks the end track can follow: within one step of its tempo, and not its artist."""
    e_bpm = float(lib.bpm[end])
    folded = np.array([rec.fold_bpm(e_bpm, c) if not math.isnan(c) else np.nan for c in lib.bpm])
    with np.errstate(invalid="ignore"):
        ok = np.abs(folded - lib.bpm) / lib.bpm <= STEP_LIMIT + 1e-9
    ok &= ~np.isnan(lib.bpm)
    if lib.artist[end]:
        ok &= _artist_mask(lib, end)
    return ok


def _hops_to_end(lib: _Library, end: int) -> np.ndarray:
    """For every track, the fewest steps (each at most STEP_LIMIT, at the folded tempo) from its tempo to the end
    track's over the tempos the library can place; inf where no path exists. Counted on the distinct tempos,
    so it ignores which tracks a plan has already used: a plan can still be cut short, and says so."""
    values = np.unique(np.append(lib.bpm[lib.eligible], lib.bpm[end]))
    n = len(values)
    step = np.zeros((n, n), dtype=bool)  # step[i, j]: from tempo i to tempo j is one allowed step
    for i, v in enumerate(values):
        step[i] = np.abs(_fold_all(values, v) - v) / v <= STEP_LIMIT + 1e-9
    hops = np.full(n, np.inf)
    hops[int(np.searchsorted(values, lib.bpm[end]))] = 0
    frontier = hops == 0
    for d in range(1, n + 1):
        nxt = ~np.isfinite(hops) & step[:, frontier].any(axis=1)
        if not nxt.any():
            break
        hops[nxt] = d
        frontier = nxt
    # Only the eligible tempos and the end's are in `values`: any other track (retired, excluded, a tempo above
    # them all) gets inf, which is harmless, since a step never takes a track that is not eligible.
    out = np.full(len(lib.bpm), np.inf)
    known = np.flatnonzero(~np.isnan(lib.bpm))
    at = np.minimum(np.searchsorted(values, lib.bpm[known]), n - 1)
    hit = values[at] == lib.bpm[known]
    out[known[hit]] = hops[at[hit]]
    return out


def plan(session: Session, opts: PlanOptions) -> dict:
    """The planned set: its rows with every transition's reasons, the arc, and a summary. Reads only."""
    started = time.perf_counter()
    if opts.arc not in ARCS:
        raise PlanError("Άγνωστη καμπύλη ενέργειας.")
    if (opts.minutes is None) == (opts.track_count is None):
        raise PlanError("Δώσε διάρκεια σε λεπτά ή αριθμό tracks.")
    if opts.track_count is not None and not 2 <= opts.track_count <= MAX_TRACKS:
        raise PlanError(f"Ο αριθμός tracks πρέπει να είναι από 2 έως {MAX_TRACKS}.")
    if opts.minutes is not None and not 10 <= opts.minutes <= MAX_MINUTES:
        raise PlanError(f"Η διάρκεια πρέπει να είναι από 10 έως {MAX_MINUTES} λεπτά.")
    lib = _load(session, opts)
    if opts.start_track_id not in lib.index:
        raise PlanError("Το αρχικό track δεν βρέθηκε στη συλλογή.")
    start = lib.index[opts.start_track_id]
    end = None
    if opts.end_track_id is not None:
        if opts.end_track_id not in lib.index:
            raise PlanError("Το τελικό track δεν βρέθηκε στη συλλογή.")
        end = lib.index[opts.end_track_id]
        if end == start or end in lib.siblings.get(start, set()):
            raise PlanError("Το αρχικό και το τελικό track είναι το ίδιο.")
    if math.isnan(lib.bpm[start]):
        raise PlanError("Το αρχικό track δεν έχει BPM.")
    if end is not None and math.isnan(lib.bpm[end]):
        raise PlanError("Το τελικό track δεν έχει BPM.")
    if opts.track_count is not None and end is not None and opts.track_count < 3:
        raise PlanError("Με τελικό track, το set χρειάζεται τουλάχιστον 3 tracks.")

    s_bpm = float(lib.bpm[start])
    e_bpm = _octave(float(lib.bpm[end]), s_bpm) if end is not None else s_bpm
    if opts.bpm_drift is None:
        lo, hi = 0.0, math.inf
    else:
        lo, hi = min(s_bpm, e_bpm) - opts.bpm_drift, max(s_bpm, e_bpm) + opts.bpm_drift
    corridor = _corridor(lib, s_bpm, lo, hi)
    start_band = int(lib.eband[start]) or None
    target_seconds = opts.minutes * 60.0 if opts.minutes is not None else None
    count = opts.track_count
    end_seconds = float(lib.seconds[end]) if end is not None else 0.0
    into_end = _reaches_end(lib, end) if end is not None else None
    end_hops = _hops_to_end(lib, end) if end is not None else None
    usual_seconds = float(np.median(lib.seconds[lib.eligible])) if lib.eligible.any() else FALLBACK_SECONDS

    def reachable(state: _State) -> np.ndarray:
        """Tracks from which the end track's tempo can still be reached in the steps left (`_hops_to_end`; in
        minutes, the steps left are counted with the library's usual track length, rounded down, and never past
        the MAX_TRACKS rows a plan may have)."""
        if count is not None:
            steps = count - 1 - len(state.path)
        else:
            left = target_seconds - state.elapsed - lib.seconds - end_seconds
            steps = np.minimum(1 + np.maximum(0, np.floor(left / usual_seconds)), MAX_TRACKS - 1 - len(state.path))
        return end_hops <= steps

    def share(state: _State) -> float:
        if count is not None:
            return len(state.path) / max(1, count - 1)
        return state.elapsed / target_seconds

    used0 = frozenset({start} | lib.siblings.get(start, set())
                      | ({end} | lib.siblings.get(end, set()) if end is not None else set()))
    live = [_State((start,), (), 0.0, float(lib.seconds[start]), used0)]
    done: list[_State] = []
    stats = {"scored": 0, "bound_misses": 0, "states": 0}
    k = opts.beam_width
    for _ in range(MAX_TRACKS):
        children: list[_State] = []
        for state in live:
            stats["states"] += 1
            band = arc_band(opts.arc, share(state), start_band)
            mask = _step_mask(lib, state, corridor)
            if end is not None:
                mask &= reachable(state)
            if count is not None:
                penult = end is not None and len(state.path) + 2 == count
                groups = [(mask & into_end, True)] if penult else [(mask, False)]
            else:
                if end is None:
                    groups = [(mask, False)]
                elif len(state.path) + 2 >= MAX_TRACKS:  # the last row the track cap leaves before the end track
                    groups = [(mask & into_end, True)]
                else:  # a candidate whose length reaches the target is the last before the end track
                    reaching = state.elapsed + lib.seconds + end_seconds >= target_seconds
                    groups = [(mask & ~reaching, False), (mask & reaching & into_end, True)]
            for group_mask, bridge in groups:
                for edge in _best_edges(lib, state.path[-1], group_mask, band, end if bridge else None, k, stats):
                    i = edge.index
                    child = _State(state.path + (i,), state.edges + (edge,), state.total + edge.score,
                                   state.elapsed + float(lib.seconds[i]),
                                   state.used | {i} | lib.siblings.get(i, set()))
                    if bridge:
                        child = _close(lib, child, end, opts, share, start_band)
                        done.append(child)
                    elif (count is not None and len(child.path) == count) or (
                            count is None and end is None
                            and (child.elapsed >= target_seconds or len(child.path) >= MAX_TRACKS)):
                        done.append(child)
                    else:
                        children.append(child)
        children.sort(key=lambda s: (-s.total, tuple(lib.tracks[i].id for i in s.path)))
        if not children:
            break
        live = _distinct(children)[:k]

    short = False
    pool = done
    if not pool:  # no plan reached the length: the longest one the limits allowed
        pool = live
        short = True
    best = min(pool, key=lambda s: (-(s.total / max(1, len(s.edges))), tuple(lib.tracks[i].id for i in s.path)))
    if count is not None and len(best.path) < count:
        short = True
    # In minutes, a plan also stops at MAX_TRACKS rows (what «Δημιουργία set» takes): then the cap, not the
    # limits, made it short, and the summary says which.
    capped = target_seconds is not None and best.elapsed < target_seconds and len(best.path) >= MAX_TRACKS
    if target_seconds is not None and best.elapsed < target_seconds:
        short = True
    result = _result(session, lib, best, opts, start_band, short, stats, time.perf_counter() - started)
    result["summary"]["capped"] = capped
    return result


def _distinct(states: list[_State]) -> list[_State]:
    """Drop a state that ends on the same track with the same set of tracks as a better one (same future)."""
    seen: set[tuple[int, frozenset[int]]] = set()
    out = []
    for state in states:
        key = (state.path[-1], frozenset(state.path))
        if key not in seen:
            seen.add(key)
            out.append(state)
    return out


def _close(lib: _Library, state: _State, end: int, opts: PlanOptions, share, start_band) -> _State:
    """Append the end track, scored as a plain next track after the penultimate one."""
    band = arc_band(opts.arc, share(state), start_band)
    ctx = _context(lib, state.path[-1], band, None)
    score, reasons, match = _exact(lib, ctx, end)
    edge = _Edge(end, score, reasons, match, band, False)
    return _State(state.path + (end,), state.edges + (edge,), state.total + score,
                  state.elapsed + float(lib.seconds[end]), state.used)


def _result(session: Session, lib: _Library, state: _State, opts: PlanOptions, start_band, short: bool,
            stats: dict, seconds: float) -> dict:
    rows = []
    elapsed = 0.0
    for pos, i in enumerate(state.path):
        track, prof = lib.tracks[i], lib.profiles[i]
        edge = state.edges[pos - 1] if pos > 0 else None
        shown = rec.shown_key(track)
        rows.append({
            "track_id": track.id,
            "artist": track.artist,
            "title": track.title,
            "file_name": track.file_name,
            "bpm": rec.effective_bpm(track),
            "key": shown.key,
            "key_uncertain": shown.uncertain,
            "energy": prof.energy if prof else None,
            "energy_band": int(lib.eband[i]) or None,
            "personal_status": prof.personal_status if prof else "unknown",
            "set_role": prof.set_role if prof else None,
            "style": lib.styles[i],
            "duration": track.duration,
            "start_seconds": round(elapsed),
            "score": round(edge.score, 2) if edge else None,
            "match": edge.match if edge else None,
            "reasons": edge.reasons if edge else [],
            "target_band": edge.target_band if edge else (start_band if opts.arc == "steady" else arc_band(opts.arc, 0.0)),
            "into_end": edge.into_end if edge else False,
        })
        elapsed += float(lib.seconds[i])
    from .canonical_library import overlay
    overlay(rows, session)
    keys = [lib.cam[i] for i in state.path]
    pairs = [(a, b) for a, b in zip(keys, keys[1:]) if a >= 0 and b >= 0]
    bpms = [float(lib.bpm[i]) for i in state.path]
    matches = [e.match for e in state.edges if e.match is not None]
    return {
        "rows": rows,
        "summary": {
            "track_count": len(rows),
            "duration_seconds": round(elapsed),
            "short": short,
            "arc": opts.arc,
            "key_pairs": len(pairs),
            "key_compatible": sum(1 for a, b in pairs if _KEY[a, b] > 0),
            "bpm_min": min(bpms), "bpm_max": max(bpms),
            "mean_match": round(sum(matches) / len(matches)) if matches else None,
            "energy_rated": sum(1 for i in state.path if lib.eband[i] > 0),
            "on_arc": sum(1 for pos, e in enumerate(state.edges) if lib.eband[state.path[pos + 1]] == e.target_band),
            "milliseconds": round(seconds * 1000),
            "scored": stats["scored"],
            "bound_misses": stats["bound_misses"],
        },
    }
