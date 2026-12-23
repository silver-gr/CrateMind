"""Transparent next-track recommender.

Not "AI". A clear weighted scorer that always shows WHY a track was suggested.
Every candidate returns a list of positive/negative reason strings, a `match`
(0-100, musical fit only: tempo, key, style) and the rank score that also weighs
status, transition notes and recent plays.

The readers of a DJ rating (the taste profile's stage 3) act only in the DJ
library profile (`Context.dj`) and never on a track without the rating: a
missing rating is not a penalty.
"""
from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Optional

from sqlmodel import Session, select

from ..artist_vocab import normalize_artist_genre
from ..models import (
    ArtistProfile, DuplicateGroup, DuplicateGroupTrack, PlayEvent, Track, TrackDJProfile, TrackPairNote,
)
from .musical_key import APP_KEY_WEIGHT, KEYNET_KEY_WEIGHT, resolve_key, to_camelot as normalized_camelot
from .sql_ids import ids_in
from .taste_profile import BAND_VALUES, band_of, role_parts
from .tempo import bpm_source, effective_bpm

@dataclass
class Weights:
    bpm: float = 1.0
    energy: float = 1.0
    key: float = 1.0
    role: float = 1.0


@dataclass
class Context:
    previous_key: Optional[str] = None
    previous_bpm: Optional[float] = None
    # bridge target — the track the candidate must LEAD INTO (Track B)
    next_key: Optional[str] = None
    next_bpm: Optional[float] = None
    after_track_id: Optional[int] = None
    before_track_id: Optional[int] = None
    target_bpm: Optional[float] = None
    target_energy: Optional[int] = None
    target_role: Optional[str] = None
    max_weirdness: Optional[int] = None
    approved_only: bool = False
    need_bridge: bool = False
    exclude_ids: set[int] = field(default_factory=set)
    recently_played_ids: set[int] = field(default_factory=set)
    weights: Weights = field(default_factory=Weights)
    # style of A and B (filled by build_context; tests may set them directly)
    previous_style: Optional[str] = None
    next_style: Optional[str] = None
    # how far A's and B's keys can be trusted (key_weight; filled by build_context)
    previous_key_weight: float = 1.0
    next_key_weight: float = 1.0
    # The request's library profile: False is therapy, where no reader of a DJ rating acts.
    dj: bool = True
    # Set Builder's «Ενέργεια» direction: "free", "hold", "up" or "down".
    energy_direction: str = "free"
    # A's and B's profile rows, for the readers that compare a candidate's rating with theirs.
    previous_profile: Optional[TrackDJProfile] = None
    next_profile: Optional[TrackDJProfile] = None

    @property
    def is_bridge(self) -> bool:
        return self.before_track_id is not None or self.next_bpm is not None or self.next_key is not None


def to_camelot(key_text: Optional[str]) -> Optional[str]:
    code = normalized_camelot(key_text)
    return code.lower() if code else None


def shown_key(track: Track):
    """The track's shown key with its source and uncertain mark (`musical_key.resolve_key`)."""
    return resolve_key(track.key_text, track.key_djay, track.key_analyzed, track.key_analyzed_confidence,
                       track.key_analyzed_method, track.key_traktor, track.key_manual, track.key_keynet)


def effective_key(track: Track) -> Optional[str]:
    """The key the track shows (musical_key.resolve_key: a key picked by hand, else a tag, else the key most of the
    analyses agree on, ...)."""
    return shown_key(track).key


def key_weight(track: Track) -> float:
    """How much a track's key counts in key fit: fully for a key shown without the uncertain mark. A marked key
    counts by its confidence when it is CrateMind's own, by KEYNET_KEY_WEIGHT when it is KeyNet's, and by
    APP_KEY_WEIGHT when it is djay's or Traktor's."""
    shown = shown_key(track)
    if not shown.uncertain:
        return 1.0
    if shown.source == "analyzed":
        return min(1.0, max(0.0, track.key_analyzed_confidence or 0.0))
    if shown.source == "keynet":
        return KEYNET_KEY_WEIGHT
    return APP_KEY_WEIGHT


def key_fit(prev: Optional[str], cand: Optional[str]) -> tuple[float, Optional[str]]:
    a, b = to_camelot(prev), to_camelot(cand)
    if a is None or b is None:
        return 0.0, None
    if a == b:
        return 10.0, f"key match {b}"
    na, la = int(a[:-1]), a[-1]
    nb, lb = int(b[:-1]), b[-1]
    # adjacent on the wheel (same letter, +/-1 mod 12)
    if la == lb and (abs(na - nb) in (1, 11)):
        return 7.0, f"key adjacent {a}->{b}"
    # relative major/minor (same number, different letter)
    if na == nb and la != lb:
        return 6.0, f"key relative {a}->{b}"
    return -3.0, f"key clash {a}->{b}"


# Points a half or double tempo match scores below the same match at the stored tempo. Measured 2026-11-26
# on the user's sets (which hold no such pair, so the fold can only cost there): 3 is the smallest penalty
# that leaves every hit rate and the MRR where they were without the fold.
HALF_DOUBLE_PENALTY = 3.0


def fold_bpm(cand_bpm: float, target: float) -> float:
    """The candidate's tempo as it mixes with the target: half or double when that lands within 4% of the
    target (138 and 276 mix as one tempo), else as stored. Only a whole octave folds, so a 3:4 jump
    (146 -> 200) stays the far tempo it is."""
    for folded in (cand_bpm / 2, cand_bpm * 2):
        if abs(folded - target) / target <= 0.04:
            return folded
    return cand_bpm


def bpm_fit(cand_bpm: Optional[float], target: Optional[float]) -> tuple[float, Optional[str]]:
    """Continuous tempo fit on the relative difference: 0% -> 10, 2% -> 5, 4% -> 0, >=5.6% -> -4.
    A candidate at half or double the target's tempo is compared at the folded tempo."""
    if cand_bpm is None or target is None or cand_bpm <= 0 or target <= 0:
        return 0.0, None
    heard = fold_bpm(cand_bpm, target)
    d = abs(heard - target) / target
    score = 10.0 * max(-0.4, 1.0 - d / 0.04)
    word = "close" if d <= 0.01 else "near" if d <= 0.025 else "reachable" if d <= 0.04 else "far"
    if heard != cand_bpm:
        fold = "half" if heard < cand_bpm else "double"
        return score - HALF_DOUBLE_PENALTY, f"BPM {word} at {fold} tempo: {target:g}->{cand_bpm:g}"
    return score, f"BPM {word}: {target:g}->{cand_bpm:g}"


# Set Builder's «Ενέργεια» direction: how many bands above or below Track A's the target sits («Κράτα», «Ανέβα»,
# «Κατέβα»). "free" («Ελεύθερα») has no target, so no energy term.
ENERGY_STEP = {"hold": 0, "up": 1, "down": -1}


def energy_fit(cand_band: Optional[int], target_band: Optional[int]) -> tuple[float, Optional[str]]:
    """Energy fit in band units: the target band 8, one band away 5, two 1, three or more -3. The four steps the
    fit always had on points (each now one band, the smallest step a DJ can rate). Not measurable by the eval:
    no past set records the direction the DJ wanted; the weights are judged in use."""
    if cand_band is None or target_band is None:
        return 0.0, None
    diff = abs(cand_band - target_band)
    if diff == 0:
        return 8.0, f"energy band on target: {target_band}"
    if diff == 1:
        return 5.0, f"energy band near: {cand_band} vs {target_band}"
    if diff == 2:
        return 1.0, f"energy band ok: {cand_band} vs {target_band}"
    return -3.0, f"energy band off: {cand_band} vs {target_band}"


# Style: a track's genre on a ladder from chill to psycore; neighbours mix, far rungs rarely do.
_CHILL = {"chill", "chillout", "chill out", "psychill", "psybient", "downtempo", "ambient", "psy chill"}
# Psytrance sits on Full-On's rung: the artists it takes over were researched as Full-On, so they stay on that rung
# (against Full-On they now score as a near style rather than an exact match).
STYLE_RUNG = {
    "Psydub": 0, "Chill": 0, "Prog-psy": 1, "Zenonesque": 1, "Goa Trance": 2, "Psytrance": 3, "Full-On": 3,
    "Morning Full-On": 3, "Night Full-On": 4, "Twilight": 4, "Darkpsy": 5, "Forest": 5, "Hi-Tech": 6, "Psycore": 7,
}


def normalize_style(value: Optional[str]) -> Optional[str]:
    if not isinstance(value, str) or not value.strip():
        return None
    genre = normalize_artist_genre(value)
    if genre:
        return genre
    return "Chill" if " ".join(value.casefold().replace("-", " ").split()) in _CHILL else None


def track_style(track: Track, prof: Optional[TrackDJProfile], artist_genre: Optional[str]) -> Optional[str]:
    """The track's own substyle first, then its artist's researched genre, then the file's genre tag."""
    for value in (prof.psy_substyle if prof else None, artist_genre):
        style = normalize_style(value)
        if style:
            return style
    # A plain «Psytrance» tag (stores tag every substyle «Psy-Trance») says nothing about the style, as before
    # Psytrance became an artist genre: only a substyle or an artist's genre puts a track on its rung.
    style = normalize_style(track.genre)
    return None if style == "Psytrance" else style


def style_fit(a: Optional[str], b: Optional[str]) -> tuple[float, Optional[str]]:
    if a is None or b is None:
        return 0.0, None
    if a == b:
        return 8.0, f"style match {b}"
    gap = abs(STYLE_RUNG[a] - STYLE_RUNG[b])
    if gap == 0:
        return 6.0, f"style near {a}->{b}"
    if gap == 1:
        return 3.0, f"style near {a}->{b}"
    return 0.0, None  # two or more rungs apart: no bonus (a penalty measured worse)


# Points a bridge request (a Track B to lead into) adds to a track the DJ marked «γέφυρα». Measured 2026-11-30
# on a copy of a backup (787 bridge triples of 16 sets; a next-track request never has the bonus): against the
# hidden reader it replaces, 6 gives bridge hit@12 57 = 57, hit@48 134 -> 135, hit@96 203 -> 202 and MRR
# 0.0326 -> 0.0332; 386 triples lose 1 to 5 places to the marked tracks. Only 9 triples have a «γέφυρα» middle
# track (8 of them rise, none falls), under the 20 a benefit verdict needs, so whether it helps is UNKNOWN.
BRIDGE_ROLE_BONUS = 6.0


# Points a track the DJ marked «ανάσα» (`set_role` reset: a planned breather after a peak) gains when the DJ
# asks suggestions to come down (`energy_direction` "down"). Half the role-match bonus, under an approved
# status. Not measurable: no past set records the direction the DJ wanted, so the eval never sends one
# (2026-11-30: its ranks are byte-identical with and without this term). A first value, judged in use.
RESET_ROLE_BONUS = 4.0


# «Παρόμοιος ήχος» as a rank term, in a bridge only: points per standard deviation by which a candidate's sound
# (sound_similarity.py; the mean of its similarity to A and to B) is nearer than the other candidates'. Rank only,
# not the match. It acts only when A, B and the candidate all have a sound vector, so a library without vectors, a
# seed without one and every next-track request score exactly as before; 0 turns it off. Measured 2026-12-09 on a
# copy of a backup (717 next pairs, 706 bridge triples of 10 sets; .omc/research/night-2026-12-09/sounds-like):
# similarity alone ranks the real next track far below the scorer (next hit@96 7% against 32%); as a term it moved
# next-track requests within noise at every weight tried (0.1-12; MRR change CI spans zero), so it is not used there,
# and raised the bridge MRR at every weight. At 0.75, through eval.py: bridge hit@12 9.8 -> 10.1%, hit@48 18.8 ->
# 19.7%, hit@96 27.8 -> 27.5%, MRR 0.0379 -> 0.0441 (change +0.0062, bootstrap 95% CI +0.0020..+0.0111; 9 of the 10
# sets gain); next-track ranks byte-identical.
SOUND_WEIGHT = 0.75
SOUND_Z_CAP = 3.0          # a candidate's distance from the others' mean counts up to this many deviations
SOUND_REASON_Z = 1.5       # nearer than this (or farther than minus this) and the card says so


def sound_terms(session: Session, ctx: Context, track_ids: list[int]) -> dict[int, float]:
    """track id -> the candidate's sound score in deviations, capped (empty when the term cannot act)."""
    seeds = [i for i in (ctx.after_track_id, ctx.before_track_id) if i is not None]
    if not SOUND_WEIGHT or len(seeds) < 2:  # a bridge only: A and B
        return {}
    from . import sound_similarity

    space = sound_similarity.space(session)
    if space is None:
        return {}
    found = [sound_similarity.similarities(space, seed) for seed in seeds]
    if any(sims is None for sims in found):
        return {}
    whole = sum(sims[0] for sims in found) / len(found)
    # A value that is not finite never scores (sound_features.from_bytes already leaves such vectors out).
    rows = [(tid, space.row[tid]) for tid in track_ids if tid in space.row and math.isfinite(float(whole[space.row[tid]]))]
    if len(rows) < 2:
        return {}
    values = [float(whole[i]) for _, i in rows]
    mean = sum(values) / len(values)
    spread = (sum((v - mean) ** 2 for v in values) / len(values)) ** 0.5
    if not math.isfinite(spread) or spread <= 1e-9:
        return {}
    return {tid: max(-SOUND_Z_CAP, min(SOUND_Z_CAP, (v - mean) / spread)) for (tid, _), v in zip(rows, values)}


def _roles(value: Optional[str]) -> set[str]:
    return {part.lower() for part in role_parts(value)}


def bridge_role(prof: Optional[TrackDJProfile], dj: bool = True) -> bool:
    """Whether the track is marked as a bridge: «γέφυρα» among its roles (`set_role`, DJ profile). The older
    `transition_role` (no screen sets it) counts only while the track has no role at all, and in therapy,
    where `set_role` is never read."""
    if prof is None:
        return False
    if dj and _roles(prof.set_role):
        return "bridge" in _roles(prof.set_role)
    return "bridge" in _roles(prof.transition_role)


# «Μελωδία» weighs the key: what the key term of a pair, and its share of the match, are multiplied by when
# both tracks are «υφή» (the lowest melody band: noises, percussion, a one-note bass) and when one of them is.
# Never above 1, so no key term grows. Measured 2026-11-30 on a copy of a backup (801 next pairs, 787 bridge
# triples): every hit count and the MRR stay where they were (next 0.0353, bridge 0.0332); 5 pairs and 4 triples
# move one to four places. No replayed pair has «Μελωδία» on both tracks (42 tracks are rated, 2 of them «υφή»),
# so whether it helps is UNKNOWN there; the factors are first values, judged in use.
TEXTURE_KEY_BOTH = 0.25
TEXTURE_KEY_ONE = 0.75


def melody_key_factor(a: Optional[int], b: Optional[int]) -> tuple[float, str]:
    """How much the key counts between two tracks with these stored melodies, and the reason's suffix.
    An unrated side leaves the key as it is (1.0)."""
    band_a, band_b = band_of("melody", a), band_of("melody", b)
    if band_a is None or band_b is None or (band_a != 1 and band_b != 1):
        return 1.0, ""
    if band_a == 1 and band_b == 1:
        return TEXTURE_KEY_BOTH, " (texture: both)"
    return TEXTURE_KEY_ONE, " (texture: one)"


def _key_leg(ctx: Context, other: Optional[TrackDJProfile], prof: Optional[TrackDJProfile]) -> tuple[float, str]:
    """`melody_key_factor` for the candidate and A (or B); 1.0 outside the DJ profile."""
    if not ctx.dj or other is None or prof is None:
        return 1.0, ""
    return melody_key_factor(other.melody, prof.melody)


# Points a candidate loses when its «Σκοτεινότητα» is two or more bands from the track before it (or, in a
# bridge, from Track B): one value for any such step, the size of one key clash. Measured 2026-11-30 on a copy
# of a backup (801 next pairs, 787 bridge triples): every hit count and the MRR stay where they were. No replayed
# pair is a step of two bands (15 next pairs have darkness on both tracks), so the real next track never takes
# the penalty there: the 16 pairs and 27 triples that rise a few places only show other candidates falling, and
# whether the term helps is UNKNOWN.
DARKNESS_STEP_PENALTY = 3.0


def darkness_step(a: Optional[int], b: Optional[int]) -> tuple[float, Optional[str]]:
    """The penalty and its reason for going from stored darkness `a` to `b`; nothing when either is unrated
    or they are fewer than two bands apart. Darkness is one scale across all styles, so no style gate."""
    band_a, band_b = band_of("darkness", a), band_of("darkness", b)
    if band_a is None or band_b is None or abs(band_a - band_b) < 2:
        return 0.0, None
    return -DARKNESS_STEP_PENALTY, f"darkness step {band_a}->{band_b}"


def energy_target(ctx: Context, cand_energy: Optional[int], style: Optional[str]) -> Optional[int]:
    """The energy band a candidate is compared with, or None for no energy term.

    With a direction (DJ profile): Track A's band moved by the direction and kept inside the scale, only when A
    and the candidate both have an energy rating and their styles are known and on the same rung or one apart,
    because «Ενέργεια» is rated against the track's own style and two styles further apart do not share a scale.
    Without one: the band of `target_energy` (an API field no screen sends), with no gate."""
    if ctx.dj and ctx.energy_direction in ENERGY_STEP:
        band = band_of("energy", ctx.previous_profile.energy if ctx.previous_profile else None)
        if band is None or cand_energy is None or ctx.previous_style is None or style is None:
            return None
        if abs(STYLE_RUNG[ctx.previous_style] - STYLE_RUNG[style]) > 1:
            return None
        return min(len(BAND_VALUES["energy"]), max(1, band + ENERGY_STEP[ctx.energy_direction]))
    return band_of("energy", ctx.target_energy)


# The status's quality prior in the rank score (a track's own, not the pair's: «Βελτίωση σειράς» takes it back out).
STATUS_PRIOR = {"weapon": 12, "approved": 8, "testing": 2}


def _signed(score: float, text: str) -> str:
    return ("- " if score < 0 else "+ ") + text


def _credit(score: float, best: float, known: bool) -> float:
    """One match axis as 0..1; a candidate that lacks the value gets a little credit, not half."""
    return max(0.0, min(1.0, score / best)) if known else 0.25


def _score(track: Track, prof: Optional[TrackDJProfile], ctx: Context,
           style: Optional[str] = None) -> tuple[float, list[str], Optional[int], Optional[float]]:
    """(rank score, reasons, match 0-100 or None, tempo distance for ordering)."""
    reasons: list[str] = []
    score = 0.0
    w = ctx.weights
    axes: list[tuple[float, float]] = []  # (weight, credit) of each match axis the context can compare
    cand_bpm = effective_bpm(track)
    cand_key = effective_key(track)
    tempo_dist: Optional[float] = None

    # tempo: in bridge mode with both tempos and no explicit target, one axis at the A-B midpoint
    if ctx.is_bridge and ctx.target_bpm is None and ctx.previous_bpm and ctx.next_bpm:
        mid = (ctx.previous_bpm + fold_bpm(ctx.next_bpm, ctx.previous_bpm)) / 2
        s, _ = bpm_fit(cand_bpm, mid)
        s *= 1.5
        score += s * w.bpm
        if cand_bpm:
            heard = fold_bpm(cand_bpm, mid)
            tempo_dist = abs(heard - mid)
            text = "between A and B" if s >= 0 else "off the A-B path"
            if heard != cand_bpm:
                text += f" at {'half' if heard < cand_bpm else 'double'} tempo"
            reasons.append(_signed(s, f"BPM {text}: {ctx.previous_bpm:g}->{cand_bpm:g}->{ctx.next_bpm:g}"))
        axes.append((10.0, _credit(s, 15.0, cand_bpm is not None)))
    else:
        target = ctx.target_bpm or ctx.previous_bpm
        into_b = target is None and ctx.next_bpm is not None
        target = target or ctx.next_bpm
        s, r = bpm_fit(cand_bpm, target)
        score += s * w.bpm
        if r:
            tempo_dist = abs(fold_bpm(cand_bpm, target) - target)
            reasons.append(_signed(s, ("→ into B " if into_b else "") + r))
        if target:
            axes.append((10.0, _credit(s, 10.0, cand_bpm is not None)))

    # an uncertain key (the candidate's, or A's / B's) counts less, in the score and in the match
    # ... and so does the key between two «υφή» tracks (the key axis is musical fit, so the match follows)
    # (both only beside a printed key reason: a candidate without a key keeps its match, as no line would say why)
    cand_key_weight = key_weight(track)
    s, r = key_fit(ctx.previous_key, cand_key)
    trust = cand_key_weight * ctx.previous_key_weight if r else 1.0
    texture, note = _key_leg(ctx, ctx.previous_profile, prof) if r else (1.0, "")
    score += s * trust * texture * w.key
    if r:
        reasons.append(_signed(s, r + (" (uncertain key)" if trust < 1 else "") + note))
    if to_camelot(ctx.previous_key):
        axes.append((10.0 * trust * texture, _credit(s, 10.0, to_camelot(cand_key) is not None)))
    s, r = style_fit(ctx.previous_style, style)
    score += s
    if r:
        reasons.append(_signed(s, r))
    if ctx.previous_style:
        axes.append((8.0, _credit(s, 8.0, style is not None)))
    # rank only, not the match: darkness is mood, not musical fit
    darkness = prof.darkness if prof else None
    if ctx.dj and ctx.previous_profile:
        s, r = darkness_step(ctx.previous_profile.darkness, darkness)
        score += s
        if r:
            reasons.append(_signed(s, r))

    # bridge: the candidate must also LEAD INTO Track B (key and style per leg)
    if ctx.is_bridge:
        s, r = key_fit(cand_key, ctx.next_key)
        trust = cand_key_weight * ctx.next_key_weight if r else 1.0
        texture, note = _key_leg(ctx, ctx.next_profile, prof) if r else (1.0, "")
        score += s * trust * texture * w.key
        if r:
            reasons.append(_signed(s, "→ into B " + r + (" (uncertain key)" if trust < 1 else "") + note))
        if to_camelot(ctx.next_key):
            axes.append((10.0 * trust * texture, _credit(s, 10.0, to_camelot(cand_key) is not None)))
        s, r = style_fit(style, ctx.next_style)
        score += s
        if r:
            reasons.append(_signed(s, "→ into B " + r))
        if ctx.next_style:
            axes.append((8.0, _credit(s, 8.0, style is not None)))
        if ctx.dj and ctx.next_profile:
            s, r = darkness_step(darkness, ctx.next_profile.darkness)
            score += s
            if r:
                reasons.append(_signed(s, "→ into B " + r))

    # rank only, as before: the direction is the DJ's choice for the set, not musical fit between two tracks
    energy = prof.energy if prof else None
    s, r = energy_fit(band_of("energy", energy), energy_target(ctx, energy, style))
    score += s * w.energy
    if r:
        reasons.append(_signed(s, r))

    if ctx.target_role and prof and prof.set_role:
        if ctx.target_role.lower() in prof.set_role.lower():
            score += 8 * w.role
            reasons.append(f"+ role match: {ctx.target_role}")

    # status is a quality prior; the card's badge shows it, so it adds no reason line
    status = prof.personal_status if prof else "unknown"
    score += STATUS_PRIOR.get(status, 0)

    # rank only, not the match: a role is the DJ's intent for the track, not musical fit between two tracks
    if ctx.need_bridge and bridge_role(prof, ctx.dj):
        score += BRIDGE_ROLE_BONUS
        reasons.append("+ bridge candidate")

    # the role is the DJ's own mark for a planned breather, so no energy condition; rank only, as the bridge role
    if ctx.dj and ctx.energy_direction == "down" and prof and "reset" in _roles(prof.set_role):
        score += RESET_ROLE_BONUS
        reasons.append("+ breather role")

    if track.id in ctx.recently_played_ids:
        score -= 8
        reasons.append("- played recently")

    weird = prof.weirdness if prof else None
    if weird is not None and ctx.max_weirdness is not None and weird > ctx.max_weirdness:
        score -= 10
        reasons.append(f"- weirdness {weird} > max {ctx.max_weirdness}")

    total = sum(weight for weight, _ in axes)
    match = round(100 * sum(weight * credit for weight, credit in axes) / total) if total else None
    return score, reasons, match, tempo_dist


def _pair_note_maps(session: Session, ctx: Context):
    """Pre-fetch transition memory for the A→candidate and candidate→B legs."""
    from_a: dict[int, TrackPairNote] = {}
    to_b: dict[int, TrackPairNote] = {}
    if ctx.after_track_id is not None:
        for n in session.exec(
            select(TrackPairNote).where(TrackPairNote.from_track_id == ctx.after_track_id)
        ).all():
            if n.to_track_id not in from_a or n.id > from_a[n.to_track_id].id:  # newest note per pair wins
                from_a[n.to_track_id] = n
    if ctx.before_track_id is not None:
        for n in session.exec(
            select(TrackPairNote).where(TrackPairNote.to_track_id == ctx.before_track_id)
        ).all():
            if n.from_track_id not in to_b or n.id > to_b[n.from_track_id].id:
                to_b[n.from_track_id] = n
    return from_a, to_b


def _note_delta(n: TrackPairNote) -> float:
    """Transition memory: a rating of 3+ boosts as before, a clash (rating <= 2) subtracts, no rating keeps the plain boost."""
    if n.rating is None:
        return 6
    return 6 + n.rating if n.rating >= 3 else -(6 + (3 - n.rating))


def _note_phrase(n: TrackPairNote, lead: str) -> str:
    bits = [lead]
    if n.transition_type:
        bits.append(n.transition_type)
    if n.rating is not None:
        bits.append(f"{n.rating}/5")
    return " ".join(bits)


ACTIVE_DUPLICATE_ROLES = {None, "master", "duplicate"}


def duplicate_groups(session: Session) -> dict[int, set[int]]:
    """track id -> ids of its open duplicate groups (roles that still mean "same file"; ignored groups never)."""
    groups: dict[int, set[int]] = {}
    rows = session.exec(
        select(DuplicateGroupTrack.track_id, DuplicateGroupTrack.group_id, DuplicateGroupTrack.role)
        .join(DuplicateGroup, DuplicateGroup.id == DuplicateGroupTrack.group_id)
        .where(DuplicateGroup.status != "ignored")
    ).all()
    for track_id, group_id, role in rows:
        if role in ACTIVE_DUPLICATE_ROLES:
            groups.setdefault(track_id, set()).add(group_id)
    return groups


def artist_genre(session: Session, track: Optional[Track]) -> Optional[str]:
    if track is None or not track.artist_normalized:
        return None
    profile = session.exec(
        select(ArtistProfile).where(ArtistProfile.normalized_name == track.artist_normalized)
    ).first()
    return profile.primary_subgenre if profile else None


def style_of(session: Session, track: Optional[Track]) -> Optional[str]:
    if track is None:
        return None
    return track_style(track, session.get(TrackDJProfile, track.id), artist_genre(session, track))


def build_context(session: Session, after: Optional[Track], before: Optional[Track] = None, *,
                  exclude_ids=(), target_bpm: Optional[float] = None, target_energy: Optional[int] = None,
                  target_role: Optional[str] = None, max_weirdness: Optional[int] = None,
                  approved_only: bool = False, need_bridge: bool = False,
                  recent_days: Optional[int] = 30, dj: bool = True, energy_direction: str = "free") -> Context:
    """The one context both routes (and the offline evaluation) score with. Without an explicit
    target_bpm the scorer aims at A's tempo, or the A-B midpoint in bridge mode."""
    recent: set[int] = set()
    if recent_days:
        cutoff = datetime.now(UTC) - timedelta(days=recent_days)
        recent = set(session.exec(select(PlayEvent.track_id).where(PlayEvent.played_at >= cutoff)).all())
    return Context(
        previous_key=effective_key(after) if after else None,
        previous_bpm=effective_bpm(after) if after else None,
        next_key=effective_key(before) if before else None,
        next_bpm=effective_bpm(before) if before else None,
        after_track_id=after.id if after else None,
        before_track_id=before.id if before else None,
        target_bpm=target_bpm,
        target_energy=target_energy,
        target_role=target_role,
        max_weirdness=max_weirdness,
        approved_only=approved_only,
        need_bridge=need_bridge or before is not None,
        exclude_ids=set(exclude_ids),
        recently_played_ids=recent,
        previous_style=style_of(session, after),
        next_style=style_of(session, before),
        previous_key_weight=key_weight(after) if after else 1.0,
        next_key_weight=key_weight(before) if before else 1.0,
        dj=dj,
        energy_direction=energy_direction,
        previous_profile=session.get(TrackDJProfile, after.id) if after else None,
        next_profile=session.get(TrackDJProfile, before.id) if before else None,
    )


def recommend(session: Session, ctx: Context, limit: int = 20) -> list[dict]:
    rows = session.exec(
        select(Track, TrackDJProfile, ArtistProfile.primary_subgenre)
        .join(TrackDJProfile, TrackDJProfile.track_id == Track.id, isouter=True)
        .join(ArtistProfile, ArtistProfile.normalized_name == Track.artist_normalized, isouter=True)
        .where(Track.missing == False)  # noqa: E712
    ).all()

    from_a, to_b = _pair_note_maps(session, ctx)

    # A, B and everything excluded take their open duplicate copies with them.
    groups = duplicate_groups(session)
    excluded = set(ctx.exclude_ids) | {i for i in (ctx.after_track_id, ctx.before_track_id) if i is not None}
    excluded_groups = set().union(*(groups.get(i, set()) for i in excluded))

    candidates = []
    for track, prof, genre in rows:
        if track.id in excluded or groups.get(track.id, set()) & excluded_groups:
            continue
        status = prof.personal_status if prof else "unknown"
        if status in ("retired", "avoid"):
            continue
        if ctx.approved_only and status not in ("approved", "weapon"):
            continue
        candidates.append((track, prof, genre, status))
    sound = sound_terms(session, ctx, [track.id for track, *_ in candidates])

    results: list[dict] = []
    for track, prof, genre, status in candidates:
        style = track_style(track, prof, genre)
        score, reasons, match, tempo_dist = _score(track, prof, ctx, style)
        z = sound.get(track.id)
        if z is not None:
            score += SOUND_WEIGHT * z
            if z >= SOUND_REASON_Z:
                reasons.append("+ similar sound")
            elif z <= -SOUND_REASON_Z:
                reasons.append("- different sound")

        # transition memory: did you note these pairings worked before?
        note_a = from_a.get(track.id)
        if note_a is not None:
            delta = _note_delta(note_a)
            score += delta
            reasons.append("+ " + _note_phrase(note_a, "noted A→this worked:") if delta > 0
                           else "- σημειώθηκε ότι η μετάβαση A→αυτό δεν δούλεψε")
        note_b = to_b.get(track.id)
        if note_b is not None:
            delta = _note_delta(note_b)
            score += delta
            reasons.append("+ " + _note_phrase(note_b, "noted this→B worked:") if delta > 0
                           else "- σημειώθηκε ότι η μετάβαση αυτό→B δεν δούλεψε")

        bpm = effective_bpm(track)
        results.append({
            "track_id": track.id,
            "artist": track.artist,
            "title": track.title,
            "bpm": bpm,
            "key": effective_key(track),
            "bpm_is_analyzed": bool(bpm_source(track) and not bpm_source(track).startswith(("metadata", "manual:metadata"))),
            "key_is_analyzed": shown_key(track).source not in (None, "metadata", "manual"),
            "key_uncertain": shown_key(track).uncertain,  # the card's key pill only; the score has its own key weight
            "energy": prof.energy if prof else None,
            "set_role": prof.set_role if prof else None,
            "vocal_density": prof.vocal_density if prof else None,  # shown as a chip; nothing scores it
            "personal_status": status,
            "style": style,
            "bpm_delta_pct": round((fold_bpm(bpm, ctx.previous_bpm) - ctx.previous_bpm) / ctx.previous_bpm * 100, 1)
            if bpm and ctx.previous_bpm else None,
            "match": match,
            "score": round(score, 2),
            "reasons": reasons,
            "_order": (-score, -(match if match is not None else -1),
                       tempo_dist if tempo_dist is not None else float("inf"), track.id),
        })

    results.sort(key=lambda r: r["_order"])
    picked: list[dict] = []
    seen_groups: set[int] = set()
    for row in results:  # one copy per open duplicate group: the best-ranked
        row_groups = groups.get(row["track_id"], set())
        if row_groups & seen_groups:
            continue
        seen_groups |= row_groups
        del row["_order"]
        picked.append(row)
        if len(picked) >= limit:
            break

    from .canonical_library import overlay
    overlay(picked, session)
    return picked


def score_tracks(session: Session, ctx: Context, track_ids: Iterable[int], *, reasons: bool = False) -> list[dict]:
    """The match and rank score of the given tracks after Track A, as `recommend` scores them, without its limit
    and without leaving out avoid or retired. A, its open copies, missing files and unknown ids get no row."""
    rows = session.exec(
        select(Track, TrackDJProfile, ArtistProfile.primary_subgenre)
        .join(TrackDJProfile, TrackDJProfile.track_id == Track.id, isouter=True)
        .join(ArtistProfile, ArtistProfile.normalized_name == Track.artist_normalized, isouter=True)
        .where(Track.missing == False, ids_in(Track.id, track_ids))  # noqa: E712
    ).all()
    from_a, _ = _pair_note_maps(session, ctx)
    groups = duplicate_groups(session)
    own_groups = groups.get(ctx.after_track_id, set())

    results: list[dict] = []
    for track, prof, genre in rows:
        if track.id == ctx.after_track_id or groups.get(track.id, set()) & own_groups:
            continue
        score, why, match, _ = _score(track, prof, ctx, track_style(track, prof, genre))
        note = from_a.get(track.id)
        if note is not None:
            delta = _note_delta(note)
            score += delta
            why.append("+ " + _note_phrase(note, "noted A→this worked:") if delta > 0
                       else "- σημειώθηκε ότι η μετάβαση A→αυτό δεν δούλεψε")
        bpm = effective_bpm(track)
        row = {
            "track_id": track.id,
            "match": match,
            "score": round(score, 2),
            "bpm_delta_pct": round((fold_bpm(bpm, ctx.previous_bpm) - ctx.previous_bpm) / ctx.previous_bpm * 100, 1)
            if bpm and ctx.previous_bpm else None,
        }
        if reasons:
            row["reasons"] = why
        results.append(row)
    return results
