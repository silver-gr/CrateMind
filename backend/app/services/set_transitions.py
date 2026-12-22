"""Set-transition vocabulary and the transparent «Αυτόματο» (Auto) resolver.

Pure functions only: no database access, no audio. The resolver picks a named
preset for an ordered pair of tracks from BPM, key and the two tracks' «Μελωδία»,
and returns machine reason codes (the frontend maps them to Greek copy).

Desktop API process rule: stdlib + the recommender's key helper and the taste
profile's band test only (no numpy).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, replace
from typing import Literal

from .recommender import key_fit
from .taste_profile import texture_pair

# A name missing from PRESETS is chosen by hand in the editor: the frontend holds its spec (presets.ts
# HAND_PRESETS and HAND_RECIPES), Auto never picks it. The recipes are "bass_swap" to "short_lull".
Preset = Literal["auto", "custom", "fade", "rise", "blend", "wave", "melt", "slam", "dissolve",
                 "surge", "afterglow", "echo_out", "long_blend", "lull_drop", "band_by_band",
                 "bass_swap", "journey", "borrowed_drop", "top_first", "cut_on_one", "echo_tail",
                 "short_lull", "none"]
VolumeCurve = Literal["smooth", "overlap", "fade_fade", "cut_fade", "fade_cut", "center_cut",
                      "linear", "fade_fast", "echo_out", "lull_drop", "carry", "ring", "enter_end",
                      "enter_build", "echo_line"]
EqCurve = Literal["bass_swap_center", "bass_swap_end", "bass_swap_start", "three_band",
                  "bass_cut_quick", "bass_cut_long", "fade_out_start", "bass_fade_out",
                  "bass_swap_staged", "band_by_band", "bass_swap_beat", "bass_swap_ring", "top_first",
                  "bass_out_last", "none"]
FilterCurve = Literal["lpf_out", "lpf_in", "lpf_in_lpf_out", "lpf_in_hpf_out", "hpf_out", "hpf_in",
                      "hpf_in_hpf_out", "hpf_in_lpf_out", "hpf_half_out", "lpf_tail", "none"]

LOOP_BEATS = (1, 2, 4, 8, 16)
BARS_MIN, BARS_MAX = 1, 64
POINTS_MAX = 4 * BARS_MAX + 2
_POINT_RANGES = {"volume": (0, 1), "eq_lo": (-1, 0), "filter": (-1, 1)}
_POINT_SIDES = {"out", "in"}
_IN_END = {"volume": 1, "eq_lo": 0, "filter": 0}
MAX_RATE_DEVIATION = 0.16   # the incoming deck's pitch range
CLOSE_RATE_DEVIATION = 0.03
KEY_CLASH_BARS = 8

REASON_CODES = ("same_key", "adjacent_key", "relative_key", "key_clash", "key_unknown", "texture_pair",
                "bpm_close", "bpm_far", "bpm_out_of_range", "bpm_unknown", "profile_cut")

_FOLD_LO, _FOLD_HI = math.sqrt(0.5), math.sqrt(2.0)


@dataclass(frozen=True)
class PresetSpec:
    volume: str
    eq: str
    filter: str
    bars: int
    loop_beats: int | None = None


# Mirrored in frontend/src/lib/transitions/presets.json (checked by a test).
# "none" is a hard cut: center_cut keeps it distinguishable from "fade" by curves alone.
PRESETS: dict[str, PresetSpec] = {
    "fade": PresetSpec("smooth", "none", "none", 4),
    "rise": PresetSpec("overlap", "bass_swap_end", "lpf_in_hpf_out", 8),
    "blend": PresetSpec("overlap", "three_band", "none", 8),
    "wave": PresetSpec("overlap", "bass_swap_center", "lpf_in_lpf_out", 8),
    "melt": PresetSpec("fade_fade", "bass_swap_center", "hpf_in_hpf_out", 8),
    "slam": PresetSpec("center_cut", "bass_cut_quick", "none", 1),
    "dissolve": PresetSpec("fade_cut", "bass_swap_end", "hpf_half_out", 8),
    "surge": PresetSpec("overlap", "bass_swap_start", "hpf_in", 4, 4),
    "afterglow": PresetSpec("smooth", "bass_swap_center", "none", 8),
    "bass_swap": PresetSpec("carry", "bass_swap_beat", "none", 24),
    "cut_on_one": PresetSpec("enter_end", "bass_out_last", "none", 2),
    "echo_tail": PresetSpec("echo_line", "none", "none", 8),
    "none": PresetSpec("center_cut", "none", "none", 0),
}


@dataclass(frozen=True)
class ProfileHints:
    """The two cut switches of a track's profile. A yes acts only on a tempo out of the pitch range: Auto
    then answers ``cut_on_one`` with ``profile_cut`` in place of ``echo_tail``. (``transition_role`` is
    not read here.)"""
    can_cut_into: bool | None
    can_cut_out_of: bool | None


@dataclass(frozen=True)
class PairInput:
    from_bpm: float | None
    to_bpm: float | None
    from_key: str | None
    to_key: str | None
    from_profile: ProfileHints | None
    to_profile: ProfileHints | None
    # The two tracks' stored «Μελωδία» (None = unrated). The route fills them in the DJ profile only.
    from_melody: int | None = None
    to_melody: int | None = None


@dataclass(frozen=True)
class Resolved:
    preset: str
    volume_curve: str
    eq_curve: str
    filter_curve: str
    bars: int
    loop_beats: int | None
    tempo_match: bool
    reasons: tuple[str, ...]


def tempo_match_rate(from_bpm: float, to_bpm: float) -> float:
    """The incoming deck's playback rate: from/to folded into [0.7071, 1.4142).

    Same quantity as the frontend's ``tempoMatchRate``; eligibility is
    ``abs(rate - 1) <= MAX_RATE_DEVIATION``.
    """
    if not (from_bpm > 0 and to_bpm > 0):
        raise ValueError("BPM must be positive and finite")
    rate = from_bpm / to_bpm
    if not (math.isfinite(rate) and rate > 0):  # an underflowed 0.0 would never fold
        raise ValueError("BPM must be positive and finite")
    while rate < _FOLD_LO:
        rate *= 2
    while rate >= _FOLD_HI:
        rate /= 2
    return rate


def anchor_error(value: float | None, duration: float | None) -> str | None:
    """Why an anchor (seconds into a track) is invalid, or None if it is usable."""
    if value is None:
        return None
    if not math.isfinite(value) or value < 0:
        return "must be a finite time >= 0"
    if duration is not None and math.isfinite(duration) and duration > 0 and value >= duration:
        return "exceeds track duration"
    return None


def _finite_number(value: object) -> bool:
    return type(value) is int or (type(value) is float and math.isfinite(value))


def _line_error(line: object, family: str, side: str) -> str | None:
    if not isinstance(line, list) or not 2 <= len(line) <= POINTS_MAX:
        return f"Κάθε γραμμή πρέπει να έχει από 2 έως {POINTS_MAX} σημεία."
    for point in line:
        if not isinstance(point, list) or len(point) != 2 or not all(map(_finite_number, point)):
            return "Κάθε σημείο πρέπει να έχει δύο πεπερασμένους αριθμούς."
    if line[0][0] != 0 or line[-1][0] != 1:
        return "Η γραμμή πρέπει να ξεκινά στο 0 και να τελειώνει στο 1."
    previous_u = None
    repeated = False
    for u, _ in line:
        if previous_u is not None and u < previous_u:
            return "Τα σημεία πρέπει να είναι σε χρονική σειρά."
        if u == previous_u and (u == 0 or repeated):
            return "Στην ίδια θέση επιτρέπονται έως δύο σημεία και στην αρχή μόνο ένα."
        repeated = u == previous_u
        previous_u = u
    low, high = _POINT_RANGES[family]
    if any(not low <= v <= high for _, v in line):
        return "Η τιμή ενός σημείου είναι έξω από τα όρια της καμπύλης."
    end = line[-1][1]
    if side == "in" and end != _IN_END[family]:
        return "Η καμπύλη εισόδου πρέπει να τελειώνει στην ουδέτερη τιμή της."
    if family == "volume" and side == "out" and end != 0:
        return "Η ένταση εξόδου πρέπει να τελειώνει στο μηδέν."
    return None


def curve_points_error(value: object, preset: str, out_anchor_s: float | None,
                       in_anchor_s: float | None) -> str | None:
    """Validate the stored lines before either the API or importer writes them."""
    if value is None:
        return None
    if not isinstance(value, dict):
        return "Τα σημεία καμπύλης πρέπει να δίνονται ως αντικείμενο."
    if not value:
        return None
    if value.keys() - _POINT_RANGES.keys():
        return "Σημεία δέχονται μόνο η ένταση, τα μπάσα και το φίλτρο."
    for lines in value.values():
        if not isinstance(lines, dict) or not lines or lines.keys() - _POINT_SIDES:
            return "Κάθε καμπύλη πρέπει να έχει γραμμή εισόδου ή εξόδου ή και τις δύο."
    for family, lines in value.items():
        for side, line in lines.items():
            if problem := _line_error(line, family, side):
                return problem
    if preset != "custom":
        return "Τα σημεία καμπύλης επιτρέπονται μόνο στην «Προσαρμογή»."
    if out_anchor_s is None or in_anchor_s is None:
        return "Τα σημεία καμπύλης χρειάζονται θέση έναρξης και για τα δύο κομμάτια."
    return None


def materialise(preset: str, reasons: tuple[str, ...] = (), tempo_match: bool = True) -> Resolved:
    """A named preset's spec. ``auto``/``custom`` have no fixed spec."""
    spec = PRESETS.get(preset)
    if spec is None:
        raise ValueError(f"no fixed spec for preset {preset!r}")
    return Resolved(preset, spec.volume, spec.eq, spec.filter, spec.bars, spec.loop_beats,
                    tempo_match, reasons)


def stored_preset(volume_curve: str, eq_curve: str, filter_curve: str, loop_beats: int | None) -> str | None:
    """The table name whose curves and loop match a stored row's (bars are free), else None. Never "none":
    a cut has 0 bars, and a row with bars is no cut."""
    stored = (volume_curve, eq_curve, filter_curve, loop_beats)
    return next((name for name, spec in PRESETS.items()
                 if name != "none" and (spec.volume, spec.eq, spec.filter, spec.loop_beats) == stored), None)


def swap_bars(bpm: float | None) -> int:
    """The length of ``bass_swap`` by the outgoing tempo. Twin of ``swapBars`` in presets.ts (shared vectors)."""
    if bpm is None or not bpm > 0:
        return PRESETS["bass_swap"].bars
    return 16 if bpm < 125 else 48 if bpm < 143 else 24 if bpm < 173 else 16


def _key_reason(from_key: str | None, to_key: str | None) -> tuple[float, str]:
    score, text = key_fit(from_key, to_key)
    if text is None:
        return score, "key_unknown"
    if score >= 10:
        return score, "same_key"
    if score >= 7:
        return score, "adjacent_key"
    if score >= 6:
        return score, "relative_key"
    return score, "key_clash"


def resolve_auto(pair: PairInput) -> Resolved:
    """Pick the Auto preset for a pair; ``Resolved.preset`` is the resolved name."""
    key_score, key_reason = _key_reason(pair.from_key, pair.to_key)
    good_key = key_score >= 6
    # Two «υφή» tracks (noises, percussion, a one-note bass) play together whatever their keys: the key is safe.
    # Both sides must be rated «υφή»; a key that is already good gets no extra code.
    key_reasons: tuple[str, ...] = (key_reason,)
    if not good_key and texture_pair(pair.from_melody, pair.to_melody):
        good_key, key_reasons = True, (key_reason, "texture_pair")

    try:
        rate: float | None = tempo_match_rate(pair.from_bpm or 0.0, pair.to_bpm or 0.0)
    except ValueError:
        rate = None
    if rate is None:
        return materialise("fade", ("bpm_unknown", key_reason), tempo_match=False)

    deviation = abs(rate - 1)
    if deviation > MAX_RATE_DEVIATION:
        cut_ok = bool((pair.from_profile and pair.from_profile.can_cut_out_of)
                      or (pair.to_profile and pair.to_profile.can_cut_into))
        reasons = ("bpm_out_of_range", key_reason)
        if cut_ok:
            return materialise("cut_on_one", (*reasons, "profile_cut"), tempo_match=False)
        return materialise("echo_tail", reasons, tempo_match=False)

    bpm_reason = "bpm_close" if deviation <= CLOSE_RATE_DEVIATION else "bpm_far"
    # Two keys that do not fit (or an unknown one) sound together for a short time only.
    bars = swap_bars(pair.from_bpm) if good_key else KEY_CLASH_BARS
    return replace(materialise("bass_swap", (*key_reasons, bpm_reason)), bars=bars)
