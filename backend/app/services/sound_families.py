"""«Οικογένειες ήχου»: the library's sound vectors grouped into families of tracks that sound alike (NumPy only).

The space is sound_similarity's (each dimension z-scored over the library, the blocks weighed; a track without a
groove has a zero groove part) plus one tempo column (the log of the BPM the groove was folded with, z-scored,
weighing TEMPO_WEIGHT), each row scaled to unit length, so the clustering follows the cosine the «Παρόμοιος ήχος»
list ranks by, with the tempo added: without it a family's BPM ran over 55 BPM (10th to 90th percentile) on the
owner's library, about what a random split gives, since the vector holds the groove's shape but not its speed. Spherical k-means: k-means++ seeding from a fixed seed, N_INIT starts, the start with
the least spread kept. k is chosen per library from K_MIN..K_MAX (never more than one family per PER_FAMILY tracks)
by the mean silhouette on a fixed sample, the smallest k within K_TOLERANCE of the best: measured on a copy of the
owner's library (the lane's report, outside the repository: CrateMind-night2/reports/sound-families/).

The result is derived data: `track_sounds.family` (1-based) and `family_method`, written by `assign`, the step the
analysis runs after the sound vectors. A family counts only with `family_method == METHOD`: a re-measured vector
loses its method in detect_sounds but keeps its number, which a full regrouping takes as the hint for `renumber`. A run with few new vectors (at most NEW_SHARE of the library) gives
each new one the family whose centre is nearest and leaves every other track where it was; any other run clusters
again, and the new families take the old numbers they overlap most, so `family:N` and a family's place stay put
across runs as far as the music allows. Nothing here reads a file or names a family: the route gives the facts
(sub-genre mix, BPM range, energy band, artists, a sound trait) and the page writes the name.
"""
from __future__ import annotations

import threading
from collections import Counter

import numpy as np
from sqlmodel import Session, select

from ..models import ArtistProfile, Track, TrackDJProfile, TrackSound
from . import sound_features, sound_similarity
from .sql_ids import ids_in
from .taste_profile import band_of

METHOD = "families-v1"
SEED = 20261209
N_INIT = 4
MAX_ITER = 60
K_MIN, K_MAX = 12, 30
K_STEP = 2
PER_FAMILY = 25            # at most one family per this many tracks
MIN_TRACKS = 2 * PER_FAMILY  # fewer measured tracks than this: no families
TEMPO_WEIGHT = 1.0          # the tempo column's weight beside the similarity's blocks (timbre 2.25, groove 1.25)
K_TOLERANCE = 0.01         # the smallest k whose silhouette is within this of the best
SILHOUETTE_SAMPLE = 1500
NEW_SHARE = 0.1
EXAMPLES = 4

# A family's sound trait: one dimension of the vector (block, index inside it), read as the family's mean z-score.
# High means the first code, low the second. The page words them (lib/soundFamilies.ts, compared by a test). The
# spectral centroid is left out: on the owner's library a family's mean centroid and mean flatness moved together
# (every family's two z within 0.15 of each other), so «φωτεινό» would only repeat «πυκνό».
TRAITS: dict[str, tuple[str, int, str, str]] = {
    "noise": ("shape", 2, "dense", "clean"),          # log spectral flatness: noise-like and full against tonal
    "sub": ("balance", 0, "deep_sub", "light_sub"),   # share of the energy at 20-60 Hz
    "air": ("balance", 5, "airy", "dark_top"),        # share of the energy at 6-11 kHz
    "pump": ("depth", 0, "pumping", "steady"),        # how hard the low band (kick and bass) moves on the beat
}
TRAIT_CODES = tuple(code for _, _, high, low in TRAITS.values() for code in (high, low))
TRAIT_MIN_Z = 0.35         # 11 of the 12 families on the owner's library show one


# --- the clustering (pure) -------------------------------------------------

def tempo_part(bpms: np.ndarray) -> np.ndarray:
    """One column: the log BPM z-scored over the tracks that have one, scaled to weigh TEMPO_WEIGHT (zero, the
    library's average, where the BPM is unknown)."""
    bpms = np.asarray(bpms, dtype=float)
    known = np.isfinite(bpms) & (bpms > 0)
    col = np.zeros(bpms.size)
    if known.sum() >= 2:
        logs = np.log(bpms[known])
        col[known] = (logs - logs.mean()) / max(float(logs.std()), sound_similarity.STD_FLOOR)
    return col[:, None] * np.sqrt(TEMPO_WEIGHT)


def unit_rows(sp: sound_similarity.Space, bpms: np.ndarray | None = None) -> np.ndarray:
    """The rows the families are made of: the similarity space, with the tempo column when `bpms` (in the space's
    row order, NaN for none) is given, each row scaled to unit length."""
    parts = [sp.timbre, sp.groove] + ([tempo_part(bpms)] if bpms is not None else [])
    x = np.hstack(parts)
    return x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-12)


def _bpms(sp: sound_similarity.Space, rows: list[TrackSound]) -> np.ndarray:
    """The BPM each vector's groove was folded with (track_sounds.bpm), in the space's row order."""
    folded = {r.track_id: r.bpm for r in rows}
    return np.array([folded.get(int(t)) or np.nan for t in sp.ids], dtype=float)


def _seed_centres(x: np.ndarray, k: int, rng: np.random.Generator) -> np.ndarray:
    """k-means++ on the cosine distance: each next centre drawn with a probability that grows with the distance."""
    n = x.shape[0]
    centres = [int(rng.integers(n))]
    dist = 1.0 - x @ x[centres[0]]
    for _ in range(1, k):
        weights = np.maximum(dist, 0.0) ** 2
        total = weights.sum()
        pick = int(rng.integers(n)) if total <= 0 else int(rng.choice(n, p=weights / total))
        centres.append(pick)
        dist = np.minimum(dist, 1.0 - x @ x[pick])
    return x[centres].copy()


def _normalise(c: np.ndarray) -> np.ndarray:
    return c / np.maximum(np.linalg.norm(c, axis=1, keepdims=True), 1e-12)


def _centres(x: np.ndarray, labels: np.ndarray, k: int) -> np.ndarray:
    onehot = np.zeros((x.shape[0], k))
    onehot[np.arange(x.shape[0]), labels] = 1.0
    return _normalise(onehot.T @ x)


def kmeans(x: np.ndarray, k: int, seed: int = SEED, n_init: int = N_INIT) -> tuple[np.ndarray, np.ndarray]:
    """(labels 0..k-1, unit centres) of unit rows `x`; the same input and seed always give the same answer."""
    rng = np.random.default_rng(seed)
    best: tuple[float, np.ndarray, np.ndarray] | None = None
    for _ in range(n_init):
        centres = _seed_centres(x, k, rng)
        labels = np.full(x.shape[0], -1)
        for _ in range(MAX_ITER):
            new = np.argmax(x @ centres.T, axis=1)
            if np.array_equal(new, labels):
                break
            labels = new
            counts = np.bincount(labels, minlength=k)
            centres = _centres(x, labels, k)
            for j in np.flatnonzero(counts == 0):
                # An empty family takes the row that fits its own (unit) centre worst, never the last row of a family.
                fit = np.einsum("ij,ij->i", x, centres[labels])
                fit[counts[labels] <= 1] = np.inf
                far = int(np.argmin(fit))
                if not np.isfinite(fit[far]):
                    break
                donor = labels[far]
                labels[far] = j
                counts[donor] -= 1
                counts[j] = 1
                centres[j] = x[far]
                centres[donor] = _normalise(x[labels == donor].sum(axis=0, keepdims=True))[0]
        spread = float(np.sum(1.0 - np.einsum("ij,ij->i", x, centres[labels])))
        if best is None or spread < best[0] - 1e-9:
            best = (spread, labels.copy(), centres.copy())
    assert best is not None
    return best[1], best[2]


def silhouette(x: np.ndarray, labels: np.ndarray, sample: np.ndarray) -> float:
    """Mean silhouette (cosine distance) of the `sample` rows against every row; 0 with fewer than two families."""
    k = int(labels.max()) + 1
    counts = np.bincount(labels, minlength=k).astype(np.float64)
    if (counts > 0).sum() < 2:
        return 0.0
    d = 1.0 - x[sample].astype(np.float32) @ x.T.astype(np.float32)
    onehot = np.zeros((x.shape[0], k), dtype=np.float32)
    onehot[np.arange(x.shape[0]), labels] = 1.0
    sums = (d @ onehot).astype(np.float64)
    own = labels[sample]
    rows = np.arange(sample.size)
    a = sums[rows, own] / np.maximum(counts[own] - 1, 1)
    mean = sums / np.maximum(counts, 1)
    mean[rows, own] = np.inf
    mean[:, counts == 0] = np.inf
    b = mean.min(axis=1)
    s = (b - a) / np.maximum(np.maximum(a, b), 1e-12)
    s[counts[own] <= 1] = 0.0
    return float(s.mean())


def k_candidates(n: int) -> list[int]:
    top = min(K_MAX, n // PER_FAMILY)
    if top < 2:
        return []
    low = min(K_MIN, top)
    return list(range(low, top + 1, K_STEP)) or [top]


def choose(x: np.ndarray, seed: int = SEED, stop=None) -> tuple[np.ndarray | None, list[tuple[int, float]]]:
    """(labels, [(k, silhouette)]) for the chosen k: the smallest whose silhouette is within K_TOLERANCE of the best.
    `stop`, asked before each k, ends the choice early: the labels are then None."""
    ks = k_candidates(x.shape[0])
    if not ks:
        return np.zeros(x.shape[0], dtype=int), []
    rng = np.random.default_rng(seed + 1)
    sample = np.sort(rng.choice(x.shape[0], size=min(SILHOUETTE_SAMPLE, x.shape[0]), replace=False))
    scored, runs = [], {}
    for k in ks:
        if stop is not None and stop():
            return None, scored
        labels, _ = kmeans(x, k, seed)
        runs[k] = labels
        scored.append((k, silhouette(x, labels, sample)))
    best = max(score for _, score in scored)
    chosen = min(k for k, score in scored if score >= best - K_TOLERANCE)
    return runs[chosen], scored


def renumber(labels: np.ndarray, old: np.ndarray) -> np.ndarray:
    """Family ids (1-based) for cluster `labels`, keeping the old ids (`old`, 0 where none) of the rows: the pairs of
    (new cluster, old id) with the most rows in common are matched first; a cluster left over takes the smallest id
    not in use. Ties go to the smaller cluster index and the smaller id, so the answer is fixed."""
    k = int(labels.max()) + 1 if labels.size else 0
    pairs = Counter((int(c), int(o)) for c, o in zip(labels, old) if o > 0)
    ranked = sorted(pairs.items(), key=lambda item: (-item[1], item[0][0], item[0][1]))
    given: dict[int, int] = {}
    used: set[int] = set()
    for (cluster, family), _ in ranked:
        if cluster not in given and family not in used:
            given[cluster] = family
            used.add(family)
    free = (i for i in range(1, 10_000) if i not in used)
    for cluster in range(k):
        if cluster not in given:
            given[cluster] = next(free)
    return np.array([given[int(c)] for c in labels], dtype=int)


# --- the analysis step -----------------------------------------------------

def _rows(session: Session) -> list[TrackSound]:
    return list(session.exec(
        select(TrackSound).join(Track, Track.id == TrackSound.track_id)
        .where(Track.missing == False, TrackSound.method == sound_features.METHOD)  # noqa: E712
        .order_by(TrackSound.track_id)
    ).all())


def _usable(rows: list[TrackSound]) -> list[int]:
    return [r.track_id for r in rows if r.vector is not None and sound_features.from_bytes(r.vector) is not None]


def _with_family(session: Session) -> set[int]:
    """Every track whose track_sounds row holds a family, present or not, of any method."""
    return set(session.exec(select(TrackSound.track_id).where(TrackSound.family.is_not(None))).all())


def stale(session: Session) -> bool:
    """The step's own selection: a present track with a vector and no family of this method yet, or a family stored
    where none belongs (a missing track, a vector of an older method, a library that fell under MIN_TRACKS)."""
    rows = _rows(session)
    usable = _usable(rows)
    if len(usable) < MIN_TRACKS:
        usable = []
    have = {r.track_id for r in rows if r.family is not None and r.family_method == METHOD}
    return any(t not in have for t in usable) or bool(_with_family(session) - set(usable))


def assign(session: Session, *, force: bool = False, stop=None) -> dict:
    """Give every present track with a vector its family and store it; {"families": k, "families_new": n}. Every
    other track_sounds row loses a family it held. `force` clusters again even when only a few vectors are new; a
    `stop` during the choice of k leaves every row as it was ({"stopped": True})."""
    rows = _rows(session)
    by_id = {r.track_id: r for r in rows}
    sp = sound_similarity.build_space([(r.track_id, r.vector) for r in rows if r.vector is not None])
    given: dict[int, int] = {}
    count = new = 0
    if sp is not None and sp.ids.size >= MIN_TRACKS:
        x = unit_rows(sp, _bpms(sp, rows))
        old = np.array([by_id[int(t)].family if by_id[int(t)].family_method == METHOD and by_id[int(t)].family else 0
                        for t in sp.ids], dtype=int)
        # The number a row held, of any method: a re-measured vector (detect_sounds clears only the method) or an
        # older METHOD is still new here, but a full regrouping keeps its number where the family survives.
        hint = np.array([by_id[int(t)].family or 0 for t in sp.ids], dtype=int)
        new_rows = old == 0
        kept = np.unique(old[~new_rows])
        ks = k_candidates(old.size)
        # Only a few new vectors, and the families still fit the library's size: place the new ones, move nothing.
        if (not force and new_rows.sum() <= NEW_SHARE * old.size and ks and ks[0] <= kept.size <= ks[-1]
                and (~new_rows).sum() >= MIN_TRACKS):
            families = old.copy()
            if new_rows.any():
                centres = _normalise(np.stack([x[old == f].sum(axis=0) for f in kept]))
                families[new_rows] = kept[np.argmax(x[new_rows] @ centres.T, axis=1)]
        else:
            labels, _ = choose(x, stop=stop)
            if labels is None:
                return {"families": 0, "families_new": 0, "stopped": True}
            families = renumber(labels, hint)
        given = {int(t): int(f) for t, f in zip(sp.ids, families)}
        count, new = int(np.unique(families).size), int(new_rows.sum())
    for r in rows:
        family = given.get(r.track_id)
        method = METHOD if family is not None else None
        if r.family != family or r.family_method != method:
            r.family, r.family_method = family, method
            session.add(r)
    leftover = _with_family(session) - set(given) - {r.track_id for r in rows}
    if leftover:
        for r in session.exec(select(TrackSound).where(ids_in(TrackSound.track_id, leftover))).all():
            r.family, r.family_method = None, None
            session.add(r)
    session.commit()
    return {"families": count, "families_new": new}


# --- what the page shows ---------------------------------------------------

def _z_block(sp: sound_similarity.Space, block: str, index: int) -> np.ndarray:
    """One dimension's z-score per row, read back from the scaled space (see sound_similarity._part)."""
    slices = sound_features.block_slices()
    blocks = sound_similarity.TIMBRE_BLOCKS if block in sound_similarity.TIMBRE_BLOCKS else sound_similarity.GROOVE_BLOCKS
    part = sp.timbre if block in sound_similarity.TIMBRE_BLOCKS else sp.groove
    at = 0
    for name in blocks:
        width = slices[name].stop - slices[name].start
        if name == block:
            return part[:, at + index] / np.sqrt(sound_similarity.BLOCK_WEIGHTS[name] / width)
        at += width
    raise KeyError(block)


def trait_z(sp: sound_similarity.Space) -> dict[str, np.ndarray]:
    """Each trait dimension's z-score per row, read once per summary."""
    return {name: _z_block(sp, block, index) for name, (block, index, _, _) in TRAITS.items()}


def traits(sp: sound_similarity.Space, mask: np.ndarray, z: dict[str, np.ndarray] | None = None) -> list[str]:
    """At most three trait codes of the rows in `mask`, strongest first: a mean z of TRAIT_MIN_Z or more either way.
    The pump is read only over the rows that have a groove."""
    z = z if z is not None else trait_z(sp)
    found = []
    for name, (block, _, high, low) in TRAITS.items():
        rows = mask & sp.known if block == "depth" else mask
        if rows.sum() == 0:
            continue
        mean = float(z[name][rows].mean())
        if abs(mean) >= TRAIT_MIN_Z:
            found.append((abs(mean), high if mean > 0 else low))
    found.sort(key=lambda item: -item[0])
    return [code for _, code in found[:3]]


_SUMMARY_LOCK = threading.Lock()
_summary_cache: tuple[object, dict] | None = None


def summary(session: Session) -> dict:
    """The families as the page shows them, kept while the library stamp holds (as sound_similarity.space): per
    family its tracks, the facts its name is made of and a few tracks that sound most like it (nearest its centre).
    Read-only. The caller must not change the answer."""
    global _summary_cache
    from .canonical_library import catalog_session_matches
    from .library_stamp import library_stamp

    stamp = library_stamp() if catalog_session_matches(session) else None
    if stamp is None:
        return _summary(session)
    with _SUMMARY_LOCK:
        if _summary_cache is not None and _summary_cache[0] == stamp:
            return _summary_cache[1]
        built = _summary(session)
        _summary_cache = (stamp, built)
        return built


def _summary(session: Session) -> dict:
    from .artist_intelligence import PLACEHOLDER_ARTISTS, confirmed_substyles
    from .tempo import effective_bpm

    rows = [r for r in _rows(session) if r.vector is not None]
    sp = sound_similarity.build_space([(r.track_id, r.vector) for r in rows])
    family_of = {r.track_id: r.family for r in rows if r.family is not None and r.family_method == METHOD}
    measured = len(_usable(rows))
    if sp is None or not family_of or measured < MIN_TRACKS:
        return {"method": METHOD, "measured": measured, "assigned": 0, "min_tracks": MIN_TRACKS, "families": []}
    ids = [int(t) for t in sp.ids]
    fam = np.array([family_of.get(t, 0) for t in ids])
    tracks = {t.id: t for t in session.exec(select(Track).where(ids_in(Track.id, ids))).all()}
    profiles = dict(session.exec(select(TrackDJProfile.track_id, TrackDJProfile).where(
        ids_in(TrackDJProfile.track_id, ids))).all())
    by_artist = confirmed_substyles(session)
    x = unit_rows(sp, _bpms(sp, rows))
    z = trait_z(sp)
    keys = {t.artist_normalized for t in tracks.values() if t.artist_normalized}
    # The artist key follows «Καθαρά ονόματα» (artist_catalog.py): the name is the one «Καλλιτέχνες» shows; a key
    # without a profile shows a track's own artist, never the key itself.
    names = dict(session.exec(select(ArtistProfile.normalized_name, ArtistProfile.canonical_name)
                              .where(ids_in(ArtistProfile.normalized_name, keys))).all()) if keys else {}
    for t in tracks.values():
        if t.artist_normalized and t.artist_normalized not in names and t.artist:
            names[t.artist_normalized] = t.artist

    out = []
    for family in sorted(set(int(f) for f in fam if f > 0)):
        mask = fam == family
        members = [ids[i] for i in np.flatnonzero(mask)]
        bpms = [b for t in members if (b := effective_bpm(tracks[t]))]
        styles = []
        for t in members:
            prof = profiles.get(t)
            style = (prof.psy_substyle if prof and prof.psy_substyle else None) or by_artist.get(tracks[t].artist_normalized or "")
            if style:
                styles.append(style)
        energies = [band_of("energy", p.energy) for t in members if (p := profiles.get(t)) and p.energy is not None]
        energies = [e for e in energies if e is not None]
        artists = Counter(key for t in members
                          if (key := tracks[t].artist_normalized) and key not in PLACEHOLDER_ARTISTS and key in names)
        centre = _normalise(x[mask].sum(axis=0, keepdims=True))[0]
        near = np.flatnonzero(mask)[np.argsort(-(x[mask] @ centre), kind="stable")][:EXAMPLES]
        out.append({
            "id": family,
            "count": len(members),
            "track_ids": members,
            "bpm": [round(float(np.percentile(bpms, 25))), round(float(np.percentile(bpms, 75)))] if bpms else None,
            "bpm_median": round(float(np.median(bpms)), 1) if bpms else None,
            "substyles": [{"key": k, "share": round(n / len(members), 3)} for k, n in Counter(styles).most_common(4)],
            "substyle_known": round(len(styles) / len(members), 3),
            "energy_band": int(np.median(energies)) if energies and len(energies) >= max(3, 0.25 * len(members)) else None,
            "energy_rated": round(len(energies) / len(members), 3),
            "artists": [{"name": names[a], "count": n} for a, n in artists.most_common(3)],
            "traits": traits(sp, mask, z),
            "examples": [{"track_id": ids[i], "artist": tracks[ids[i]].artist, "title": tracks[ids[i]].title,
                          "file_name": tracks[ids[i]].file_name, "bpm": effective_bpm(tracks[ids[i]])} for i in near],
        })
    out.sort(key=lambda f: (f["bpm_median"] is None, f["bpm_median"] or 0, -f["count"], f["id"]))
    from .canonical_library import overlay
    overlay([e for f in out for e in f["examples"]], session)   # the names the lists show
    keep = ("track_id", "artist", "title", "file_name", "bpm")
    for f in out:
        f["examples"] = [{k: e.get(k) for k in keep} for e in f["examples"]]
    return {"method": METHOD, "measured": measured, "assigned": int((fam > 0).sum()), "min_tracks": MIN_TRACKS,
            "families": out}

