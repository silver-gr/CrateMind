"""«Παρόμοιος ήχος»: the tracks whose sound (timbre and groove) is nearest to a track's, read-only.

Every stored vector of the current method (sound_features.METHOD) of a present track is z-scored per dimension
over the library (the spread floored at STD_FLOOR), each block is scaled so that it weighs BLOCK_WEIGHTS[block]
whatever its number of dimensions, and two tracks are compared by the cosine of their scaled vectors. A track
whose groove is unknown (no BPM) has a zero groove part, the library's average; a seed without a groove is compared
on timbre alone (see `similarities`).

A neighbour's `percentile` is the share of the library farther from the seed than it (100: nothing closer than
it). `timbre` and `groove` are the same share for each block alone, so the list can say which part is alike.
Nothing here scores a recommendation; measured on the owner's sets in
.omc/research/night-2026-12-09/sounds-like/REPORT.md.
"""
from __future__ import annotations

import math
import threading
from dataclasses import dataclass
from typing import Optional

import numpy as np
from sqlmodel import Session, select

from ..models import Track, TrackSound
from . import sound_features

TIMBRE_BLOCKS = ("mfcc", "contrast", "shape", "balance")
GROOVE_BLOCKS = ("groove", "depth")
BLOCK_WEIGHTS = {"mfcc": 1.0, "contrast": 0.5, "shape": 0.25, "balance": 0.5, "groove": 1.0, "depth": 0.25}
STD_FLOOR = 1e-3
ALIKE_PERCENTILE = 90.0   # a block this near (or nearer) is named in the reasons


@dataclass
class Space:
    ids: np.ndarray          # track ids, row order
    timbre: np.ndarray       # rows: scaled timbre part (unit-free)
    groove: np.ndarray       # rows: scaled groove part, zero where unknown
    known: np.ndarray        # bool: groove known
    row: dict[int, int]


_LOCK = threading.Lock()
_cache: tuple[object, Space] | None = None


def _part(z: np.ndarray, blocks: tuple[str, ...]) -> np.ndarray:
    slices = sound_features.block_slices()
    cols = [z[:, slices[b]] * np.sqrt(BLOCK_WEIGHTS[b] / (slices[b].stop - slices[b].start)) for b in blocks]
    return np.concatenate(cols, axis=1)


def build_space(rows: list[tuple[int, bytes]]) -> Optional[Space]:
    """The comparison space of (track id, vector bytes) rows; None with fewer than two usable vectors."""
    ids, vecs = [], []
    for track_id, blob in rows:
        vec = sound_features.from_bytes(blob)
        if vec is not None:
            ids.append(track_id)
            vecs.append(vec)
    if len(vecs) < 2:
        return None
    x = np.stack(vecs).astype(np.float64)
    known = x[:, sound_features.block_slices()["groove_known"]][:, 0] > 0.5
    mean = x.mean(axis=0)
    std = np.maximum(x.std(axis=0), STD_FLOOR)
    if known.any():  # the groove dims are z-scored over the tracks that have a groove
        g = np.r_[sound_features.block_slices()["groove"], sound_features.block_slices()["depth"]]
        mean[g] = x[known][:, g].mean(axis=0)
        std[g] = np.maximum(x[known][:, g].std(axis=0), STD_FLOOR)
    z = (x - mean) / std
    timbre = _part(z, TIMBRE_BLOCKS)
    groove = _part(z, GROOVE_BLOCKS)
    groove[~known] = 0.0
    return Space(np.array(ids), timbre, groove, known, {int(t): i for i, t in enumerate(ids)})


def _load(session: Session) -> Optional[Space]:
    rows = session.exec(
        select(TrackSound.track_id, TrackSound.vector)
        .join(Track, Track.id == TrackSound.track_id)
        .where(Track.missing == False, TrackSound.method == sound_features.METHOD,  # noqa: E712
               TrackSound.vector.is_not(None))
        .order_by(TrackSound.track_id)
    ).all()
    return build_space(list(rows))


def space(session: Session) -> Optional[Space]:
    """The library's space, kept while the library stamp holds. Built every time for a session on another database
    (an isolated engine, a backup copy) or when the stamp cannot be read. One build at a time: a second caller waits
    and takes the first one's space. The stamp is read before the build, so a write that lands during it files the
    space under the older stamp, and the next call builds again."""
    global _cache
    from .canonical_library import catalog_session_matches
    from .library_stamp import library_stamp

    stamp = library_stamp() if catalog_session_matches(session) else None
    if stamp is None:
        return _load(session)
    with _LOCK:
        if _cache is not None and _cache[0] == stamp:
            return _cache[1]
        built = _load(session)
        _cache = (stamp, built)
        return built


def _cos(a: np.ndarray, rows: np.ndarray) -> np.ndarray:
    na = np.linalg.norm(a)
    nr = np.linalg.norm(rows, axis=1)
    return (rows @ a) / np.maximum(na * nr, 1e-12)


def similarities(sp: Space, track_id: int) -> Optional[tuple[np.ndarray, np.ndarray, np.ndarray]]:
    """(whole, timbre, groove) cosine of every row with the seed; None when the seed has no vector.
    The groove column is NaN where either side's groove is unknown.

    Every row of `whole` is on one scale. A seed with a groove is compared on timbre and groove with every row, and a
    row without a groove counts as the library's average groove (its z-scored groove part is zero), never as timbre
    alone: a timbre-only cosine runs higher (the groove part only adds norm), which lifted the tracks without a BPM
    into almost every list. A seed without a groove is compared on timbre alone with every row."""
    i = sp.row.get(int(track_id))
    if i is None:
        return None
    both = sp.known & sp.known[i]
    if sp.known[i]:
        whole = _cos(np.hstack([sp.timbre[i], sp.groove[i]]), np.hstack([sp.timbre, sp.groove]))
    else:
        whole = _cos(sp.timbre[i], sp.timbre)
    timbre = _cos(sp.timbre[i], sp.timbre)
    groove = np.where(both, _cos(sp.groove[i], sp.groove), np.nan)
    return whole, timbre, groove


def _percentile(values: np.ndarray, value: float) -> float:
    finite = values[np.isfinite(values)]
    if finite.size == 0 or not np.isfinite(value):
        return float("nan")
    return float(100.0 * np.mean(finite < value))


def _floor1(value: float) -> float:
    """One decimal, never rounded up: the page says «πιο κοντά από το N%» and must not claim a share not reached."""
    return value if not math.isfinite(value) else math.floor(value * 10.0) / 10.0


def neighbours(session: Session, track_id: int, limit: int = 12, exclude: set[int] | None = None,
               sp: Optional[Space] = None) -> Optional[list[dict]]:
    """The `limit` nearest present tracks to `track_id` (itself, `exclude` and its open duplicate copies left out),
    nearest first; None when the track has no vector yet. `sp`: the space the caller already read."""
    from .recommender import duplicate_groups

    sp = sp if sp is not None else space(session)
    if sp is None:
        return None
    sims = similarities(sp, track_id)
    if sims is None:
        return None
    whole, timbre, groove = sims
    groups = duplicate_groups(session)
    blocked = set(exclude or ()) | {int(track_id)}
    blocked_groups = set().union(*(groups.get(t, set()) for t in blocked))
    others = sp.ids != int(track_id)
    order = np.lexsort((sp.ids, -whole))
    out, seen = [], set()
    for i in order:
        tid = int(sp.ids[i])
        if tid in blocked or groups.get(tid, set()) & blocked_groups:
            continue
        g = groups.get(tid, set())
        if g & seen:  # one copy per open duplicate group: the nearest
            continue
        seen |= g
        t_pct = _percentile(timbre[others], timbre[i])
        g_pct = _percentile(groove[others], groove[i])
        out.append({
            "track_id": tid,
            "similarity": round(float(whole[i]), 4),
            "percentile": _floor1(_percentile(whole[others], whole[i])),
            "timbre": _floor1(t_pct),
            "groove": None if np.isnan(g_pct) else _floor1(g_pct),
        })
        if len(out) >= limit:
            break
    return out


def order(sp: Optional[Space], track_id: int) -> Optional[list[int]]:
    """Every comparable track but the seed, nearest first, by the drawer's own order key; None without a space or when
    the seed has no vector. Open duplicate copies are all kept: a sort needs every row."""
    if sp is None:
        return None
    sims = similarities(sp, track_id)
    if sims is None:
        return None
    whole = sims[0]
    return [int(sp.ids[i]) for i in np.lexsort((sp.ids, -whole))
            if int(sp.ids[i]) != int(track_id) and np.isfinite(whole[i])]
