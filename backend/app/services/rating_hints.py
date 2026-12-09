"""«Προτάσεις από τον ήχο»: a suggested band for a rating the DJ has not given yet, learned from the ones he has.

Read-only: nothing here writes a rating. A suggestion is shown on an empty meter as a dashed outline and becomes a
rating only when the DJ presses it (the owner's rule: derived values are overridable defaults, never bulk writes).

The model is a transparent k-nearest-neighbours vote over the tracks he rated:
- each present track with a sound vector is a point: its BPM in force (z-scored over those tracks; unknown is the
  mean) beside its sound (sound_similarity's scaled timbre and groove parts, reduced to `PCA_DIMS` principal
  components and scaled so the sound block weighs about one BPM standard deviation, `SOUND_SCALE`);
- the distance to a track of the same artist (`tracks.artist_normalized`, never empty or a placeholder credit such as
  «Unknown Artist») is multiplied by `SAME_ARTIST`,
  so the artist's own rated tracks count first;
- the `K` nearest rated tracks vote with weight 1 / (`VOTE_EASE` + distance); the band with the most weight is the
  suggestion and its share of the weight is `confidence` (the page's «Πρόταση · 74%»). The share says how far the
  neighbours agree; it is not a measured probability of being right (see the report).

Which ratings get a suggestion is `KINDS`: a kind is on only when it beat the best baseline (the most common band;
BPM alone; the artist's other tracks) by a clear margin in nested, artist-grouped cross-validation on the owner's own
ratings (.omc/research/night-2026-12-09/rating-hints/REPORT.md). On 2026-12-09 only «Σκοτεινότητα» did; energy,
melody and the sub-genre stay off, with the reason beside them. Constants were chosen by that evaluation; change them
only after measuring again.
"""
from __future__ import annotations

import math
import threading
from dataclasses import dataclass
from typing import Optional

import numpy as np
from sqlmodel import Session, select

from ..models import Track, TrackDJProfile
from . import sound_similarity, taste_profile

# kind -> on, and why (the evaluation of 2026-12-09, leave-one-track-out, the artist's other ratings known)
KINDS: dict[str, dict] = {
    "darkness": {"on": True, "why": "55% exact against 44% for the best baseline (BPM alone, or the artist's "
                                    "other tracks then BPM): +11 points, artist-bootstrap 95% CI +3..+20"},
    "energy": {"on": False, "why": "52% against 47% for BPM alone (CI 0..+10) and below the most common band on "
                                   "within-one (93% against 97%): not a clear margin"},
    "melody": {"on": False, "why": "46% against 59% for the artist's other tracks: worse than a baseline"},
}
PCA_DIMS = 16
SOUND_SCALE = 0.25        # the 16 components together weigh about one standard deviation of BPM
BPM_WEIGHT = 1.0
SAME_ARTIST = 0.25
K = 10
VOTE_EASE = 0.25
MIN_RATED = 20            # fewer rated tracks than this: no suggestion (nothing to learn from)


@dataclass
class Points:
    ids: np.ndarray                 # track ids, row order (the sound space's)
    x: np.ndarray                   # rows: [BPM z, sound components]
    artist: np.ndarray              # artist key per row ("" when none)
    row: dict[int, int]


_LOCK = threading.Lock()
_cache: tuple[object, Optional[Points]] | None = None


def build_points(sp: sound_similarity.Space, bpms: dict[int, Optional[float]], artists: dict[int, str]) -> Points:
    """The points of a sound space: pure, so the tests can feed it."""
    snd = np.hstack([sp.timbre, sp.groove]).astype(np.float64)
    snd = snd - snd.mean(axis=0)
    n = len(sp.ids)
    dims = min(PCA_DIMS, n - 1, snd.shape[1])
    if dims >= 1:
        _, s, vt = np.linalg.svd(snd, full_matrices=False)
        comp = snd @ vt[:dims].T / np.maximum(s[:dims] / math.sqrt(n), 1e-12)
    else:
        comp = np.zeros((n, 0))
    b = np.array([bpms.get(int(t)) or np.nan for t in sp.ids], dtype=np.float64)
    b[~np.isfinite(b) | (b <= 0)] = np.nan
    if np.isfinite(b).sum() >= 2:
        mu, sd = np.nanmean(b), np.nanstd(b)
        bz = (b - mu) / (sd if sd > 1e-9 else 1.0)
    else:
        bz = np.zeros(n)
    bz[~np.isfinite(bz)] = 0.0
    x = np.hstack([bz[:, None] * BPM_WEIGHT, comp * SOUND_SCALE])
    art = np.array([artists.get(int(t)) or "" for t in sp.ids], dtype=object)
    return Points(np.asarray(sp.ids), x, art, {int(t): i for i, t in enumerate(sp.ids)})


def _load(session: Session) -> Optional[Points]:
    from .artist_intelligence import PLACEHOLDER_ARTISTS
    from .tempo import effective_bpm

    sp = sound_similarity.space(session)
    if sp is None:
        return None
    wanted = {int(t) for t in sp.ids}
    bpms, artists = {}, {}
    for track in session.exec(select(Track).where(Track.missing == False)).all():  # noqa: E712
        if track.id in wanted:
            bpms[track.id] = effective_bpm(track)
            key = track.artist_normalized or ""
            artists[track.id] = "" if key in PLACEHOLDER_ARTISTS else key   # «Unknown Artist» is no one artist
    return build_points(sp, bpms, artists)


def points(session: Session) -> Optional[Points]:
    """The points, kept while the library stamp holds (as sound_similarity.space)."""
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


def suggest(pts: Points, track_id: int, rated: dict[int, int], bands: int) -> Optional[dict]:
    """The suggested band (1-based) and the share of the neighbours' weight behind it, from `rated` (track id -> band);
    None without a vector for the track or with fewer than MIN_RATED rated points. The track itself never votes."""
    i = pts.row.get(int(track_id))
    if i is None:
        return None
    rows = [(pts.row[t], b) for t, b in rated.items() if t in pts.row and t != int(track_id) and 1 <= b <= bands]
    if len(rows) < MIN_RATED:
        return None
    idx = np.array([r for r, _ in rows])
    lab = np.array([b for _, b in rows])
    d = np.sqrt(((pts.x[idx] - pts.x[i]) ** 2).sum(axis=1))
    if pts.artist[i]:
        d = np.where(pts.artist[idx] == pts.artist[i], d * SAME_ARTIST, d)
    near = np.lexsort((idx, d))[:K]          # nearest first; equal distances by row, so the answer is stable
    weight = np.zeros(bands + 1)
    for j in near:
        weight[lab[j]] += 1.0 / (VOTE_EASE + d[j])
    band = int(np.argmax(weight[1:]) + 1)
    return {"band": band, "confidence": math.floor(1000.0 * weight[band] / weight.sum()) / 1000.0}


def rated_bands(session: Session, scale: str) -> dict[int, int]:
    """Every present track's stored band of `scale` (taste_profile.band_of), rated tracks only."""
    column = getattr(TrackDJProfile, scale)
    rows = session.exec(
        select(TrackDJProfile.track_id, column).join(Track, Track.id == TrackDJProfile.track_id)
        .where(Track.missing == False, column.is_not(None))  # noqa: E712
    ).all()
    return {int(t): taste_profile.band_of(scale, v) for t, v in rows}


def hints_for(session: Session, track_id: int) -> dict[str, dict]:
    """The suggestions of the kinds that are on, for a track whose rating of that kind is empty."""
    prof = session.get(TrackDJProfile, track_id)
    pts = None
    out: dict[str, dict] = {}
    for kind, cfg in KINDS.items():
        if not cfg["on"] or (prof is not None and getattr(prof, kind) is not None):
            continue
        if pts is None:
            pts = points(session)
            if pts is None:
                return {}
        found = suggest(pts, track_id, rated_bands(session, kind), len(taste_profile.BAND_VALUES[kind]))
        if found is not None:
            out[kind] = found
    return out
