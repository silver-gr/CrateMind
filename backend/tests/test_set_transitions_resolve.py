"""Set-transition resolver: tempo-match rate, the Auto preset rules and the preset table."""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import get_args

import pytest

from app.services import set_transitions as st
from app.services.set_transitions import PairInput, ProfileHints

_TRANSITIONS = Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib" / "transitions"
PRESETS_JSON = _TRANSITIONS / "presets.json"
_SWAP_BARS = Path(__file__).parent / "fixtures/twins/swap_bars_vectors.json"
if not _SWAP_BARS.is_file():
    raise RuntimeError(f"UNKNOWN: missing swap bars vectors at {_SWAP_BARS}")


def _in_range(rate: float) -> bool:
    return abs(rate - 1) <= st.MAX_RATE_DEVIATION


def _pair(from_bpm=140.0, to_bpm=141.0, from_key="9A", to_key="9A", from_profile=None,
          to_profile=None, melodies=(None, None)) -> PairInput:
    return PairInput(from_bpm=from_bpm, to_bpm=to_bpm, from_key=from_key, to_key=to_key,
                     from_profile=from_profile, to_profile=to_profile,
                     from_melody=melodies[0], to_melody=melodies[1])


def _hints(cut_into=None, cut_out_of=None) -> ProfileHints:
    return ProfileHints(can_cut_into=cut_into, can_cut_out_of=cut_out_of)


# --- tempo_match_rate: the incoming deck's rate, from/to folded into [0.7071, 1.4142) ---

def test_rate_folds_octaves():
    assert st.tempo_match_rate(80, 160) == 1.0
    assert st.tempo_match_rate(160, 80) == 1.0


def test_rate_values_and_range():
    assert st.tempo_match_rate(140, 147) == pytest.approx(0.9524, abs=1e-4)
    assert _in_range(st.tempo_match_rate(140, 147))
    assert st.tempo_match_rate(140, 120) == pytest.approx(1.1667, abs=1e-4)
    assert not _in_range(st.tempo_match_rate(140, 120))
    assert st.tempo_match_rate(120, 140) == pytest.approx(0.8571, abs=1e-4)
    assert _in_range(st.tempo_match_rate(120, 140))  # 0.857 is inside the ±0.16 pitch range


def test_rate_boundaries_both_directions():
    assert st.tempo_match_rate(140, 121) == pytest.approx(1.157, abs=1e-3)
    assert _in_range(st.tempo_match_rate(140, 121))
    assert st.tempo_match_rate(140, 120.5) == pytest.approx(1.1618, abs=1e-4)
    assert not _in_range(st.tempo_match_rate(140, 120.5))
    # Mirrored direction: the same quantity (from/to), so its boundary sits at rate 0.84.
    assert _in_range(st.tempo_match_rate(121, 140))
    assert _in_range(st.tempo_match_rate(120.5, 140))
    assert st.tempo_match_rate(118, 140) == pytest.approx(0.8429, abs=1e-4)
    assert _in_range(st.tempo_match_rate(118, 140))
    assert st.tempo_match_rate(117.7, 140) == pytest.approx(0.8407, abs=1e-4)
    assert _in_range(st.tempo_match_rate(117.7, 140))
    assert st.tempo_match_rate(117.5, 140) == pytest.approx(0.8393, abs=1e-4)
    assert not _in_range(st.tempo_match_rate(117.5, 140))


def test_rate_fold_bounds():
    for a, b in [(70, 99), (99, 70), (60, 180), (200, 66), (128, 128)]:
        r = st.tempo_match_rate(a, b)
        assert 0.7071 <= r < 1.4143


def test_rate_rejects_non_positive():
    with pytest.raises(ValueError):
        st.tempo_match_rate(0, 120)
    with pytest.raises(ValueError):
        st.tempo_match_rate(120, -1)
    with pytest.raises(ValueError):  # the ratio underflows to 0.0; folding it would never end
        st.tempo_match_rate(5e-324, 140)


# --- swap_bars: the length of «Αλλαγή μπάσου» by the outgoing tempo (twin of presets.ts swapBars) ---

@pytest.mark.parametrize("vector", json.loads(_SWAP_BARS.read_text(encoding="utf-8"))["vectors"],
                         ids=lambda vector: str(vector["bpm"]))
def test_swap_bars_vectors(vector):
    bpm = vector["bpm"]
    assert st.swap_bars(float(bpm) if isinstance(bpm, str) else bpm) == vector["bars"]


# --- resolve_auto ---

def test_good_key_close_bpm_swaps_the_bass():
    r = st.resolve_auto(_pair(140, 141, "9A", "9A"))
    assert (r.preset, r.bars, r.tempo_match) == ("bass_swap", 48, True)
    assert r.reasons == ("same_key", "bpm_close")
    assert (r.volume_curve, r.eq_curve, r.filter_curve, r.loop_beats) == (
        "carry", "bass_swap_beat", "none", None)


def test_the_length_follows_the_outgoing_tempo():
    for from_bpm, to_bpm, bars in ((120, 122, 16), (138, 145, 48), (145, 138, 24), (150, 151, 24), (180, 182, 16)):
        r = st.resolve_auto(_pair(from_bpm, to_bpm))
        assert (r.preset, r.bars) == ("bass_swap", bars), (from_bpm, to_bpm)


def test_adjacent_and_relative_keys_are_good_keys():
    for to_key, reason in (("10A", "adjacent_key"), ("9B", "relative_key")):
        r = st.resolve_auto(_pair(140, 141, "9A", to_key))
        assert (r.preset, r.bars, r.reasons) == ("bass_swap", 48, (reason, "bpm_close"))


def test_good_key_far_bpm_keeps_the_full_length():
    r = st.resolve_auto(_pair(140, 147, "9A", "9A"))
    assert (r.preset, r.bars, r.tempo_match) == ("bass_swap", 48, True)
    assert r.reasons == ("same_key", "bpm_far")


def test_key_clash_swaps_the_bass_in_eight_bars():
    r = st.resolve_auto(_pair(140, 142, "9A", "3B"))
    assert (r.preset, r.bars, r.tempo_match) == ("bass_swap", 8, True)
    assert r.reasons == ("key_clash", "bpm_close")
    assert st.resolve_auto(_pair(140, 150, "9A", "3B")).bars == 8


def test_unknown_key_is_treated_as_a_clash():
    r = st.resolve_auto(_pair(140, 141, None, "9A"))
    assert (r.preset, r.bars) == ("bass_swap", 8)
    assert r.reasons == ("key_unknown", "bpm_close")


def test_out_of_range_bpm_leaves_with_an_echo():
    r = st.resolve_auto(_pair(98, 160))
    assert (r.preset, r.bars, r.tempo_match) == ("echo_tail", 8, False)
    assert r.reasons == ("bpm_out_of_range", "same_key")


def test_out_of_range_bpm_cuts_when_a_profile_allows_it():
    for profiles in ({"to_profile": _hints(cut_into=True)}, {"from_profile": _hints(cut_out_of=True)}):
        r = st.resolve_auto(_pair(98, 160, **profiles))
        assert (r.preset, r.bars, r.tempo_match) == ("cut_on_one", 2, False)
        assert r.reasons == ("bpm_out_of_range", "same_key", "profile_cut")
    # The switches that speak of the other end of each track say nothing about this pair.
    r = st.resolve_auto(_pair(98, 160, from_profile=_hints(cut_into=True), to_profile=_hints(cut_out_of=True)))
    assert (r.preset, r.reasons) == ("echo_tail", ("bpm_out_of_range", "same_key"))


def test_near_octave_pair_keeps_tempo_match():
    r = st.resolve_auto(_pair(80, 160))
    assert (r.preset, r.tempo_match) == ("bass_swap", True)


# --- «Μελωδία»: two «υφή» tracks are a safe key (stored 0-3; both sides must be rated) ---

def test_two_texture_tracks_get_the_full_length_over_a_key_clash():
    r = st.resolve_auto(_pair(140, 141, "9A", "3B", melodies=(2, 3)))
    assert (r.preset, r.bars, r.tempo_match) == ("bass_swap", 48, True)
    assert r.reasons == ("key_clash", "texture_pair", "bpm_close")
    r = st.resolve_auto(_pair(140, 147, "9A", "3B", melodies=(0, 2)))
    assert (r.bars, r.reasons) == (48, ("key_clash", "texture_pair", "bpm_far"))
    r = st.resolve_auto(_pair(140, 141, None, "9A", melodies=(1, 1)))
    assert (r.bars, r.reasons) == (48, ("key_unknown", "texture_pair", "bpm_close"))


def test_one_texture_side_or_an_unrated_side_changes_nothing():
    for melodies in ((2, None), (None, 2), (2, 5), (8, 2), (4, 4), (None, None)):
        r = st.resolve_auto(_pair(140, 141, "9A", "3B", melodies=melodies))
        assert (r.preset, r.bars, r.reasons) == ("bass_swap", 8, ("key_clash", "bpm_close")), melodies
        r = st.resolve_auto(_pair(140, 147, None, None, melodies=melodies))
        assert (r.preset, r.bars, r.reasons) == ("bass_swap", 8, ("key_unknown", "bpm_far")), melodies


def test_a_good_key_gets_no_texture_code():
    r = st.resolve_auto(_pair(140, 141, "9A", "9A", melodies=(2, 2)))
    assert (r.bars, r.reasons) == (48, ("same_key", "bpm_close"))
    r = st.resolve_auto(_pair(140, 147, "9A", "10A", melodies=(2, 2)))
    assert (r.bars, r.reasons) == (48, ("adjacent_key", "bpm_far"))


def test_texture_never_reaches_the_tempo_first_answers():
    r = st.resolve_auto(_pair(None, 140, "9A", "3B", melodies=(2, 2)))
    assert (r.preset, r.reasons) == ("fade", ("bpm_unknown", "key_clash"))
    r = st.resolve_auto(_pair(98, 160, "9A", "3B", melodies=(2, 2)))
    assert (r.preset, r.reasons) == ("echo_tail", ("bpm_out_of_range", "key_clash"))


def test_a_transition_role_changes_nothing():
    """`transition_role` (safe_blend, dramatic_cut: no screen sets it) once picked a preset over a key clash.
    The resolver does not take it at all: the pair resolves from tempo, key, «Μελωδία» and the cut switches."""
    assert not hasattr(ProfileHints(None, None), "transition_role")
    assert "profile_blend" not in st.REASON_CODES
    r = st.resolve_auto(_pair(140, 142, "9A", "3B", from_profile=_hints(), to_profile=_hints()))
    assert r == st.resolve_auto(_pair(140, 142, "9A", "3B"))


def test_can_cut_flags_act_only_out_of_the_tempo_range():
    for pair in (_pair(140, 141, "9A", "9A", from_profile=_hints(cut_out_of=True)),
                 _pair(140, 150, "9A", "3B", from_profile=_hints(True, True), to_profile=_hints(True, True))):
        r = st.resolve_auto(pair)
        assert r.preset == "bass_swap" and "profile_cut" not in r.reasons


def test_missing_bpm_fades_without_tempo_match():
    for pair in (_pair(None, 140), _pair(140, None), _pair(0, 140)):
        r = st.resolve_auto(pair)
        assert (r.preset, r.bars, r.tempo_match) == ("fade", 4, False)
        assert "bpm_unknown" in r.reasons


def test_reasons_are_known_codes():
    pairs = [_pair(), _pair(98, 160), _pair(140, 142, "9A", "3B"), _pair(None, None, None, None),
             _pair(140, 142, "9A", "3B", from_profile=_hints(True, True)),
             _pair(98, 160, "9A", "3B", from_profile=_hints(True, True)),
             _pair(140, 142, "9A", "3B", melodies=(2, 2)), _pair(140, 150, None, "3B", melodies=(2, 2))]
    for pair in pairs:
        assert set(st.resolve_auto(pair).reasons) <= set(st.REASON_CODES)


# --- materialise and the preset table ---

def test_materialise_none_has_zero_bars():
    r = st.materialise("none")
    assert r.bars == 0
    assert r.reasons == ()


def test_materialise_named_preset():
    r = st.materialise("surge")
    assert (r.preset, r.volume_curve, r.eq_curve, r.filter_curve, r.bars, r.loop_beats) == (
        "surge", "overlap", "bass_swap_start", "hpf_in", 4, 4)


def test_materialise_rejects_auto_and_unknown():
    for name in ("auto", "custom", "bogus"):
        with pytest.raises(ValueError):
            st.materialise(name)


def test_preset_specs_are_valid():
    assert set(st.PRESETS) == {"fade", "rise", "blend", "wave", "melt", "slam", "dissolve",
                               "surge", "afterglow", "bass_swap", "cut_on_one", "echo_tail", "none"}
    for name, spec in st.PRESETS.items():
        assert st.BARS_MIN <= spec.bars <= st.BARS_MAX or (name == "none" and spec.bars == 0)
        assert spec.loop_beats is None or (spec.loop_beats in st.LOOP_BEATS
                                           and spec.loop_beats <= 4 * spec.bars)
    combos = [(s.volume, s.eq, s.filter, s.loop_beats) for s in st.PRESETS.values()]
    assert len(combos) == len(set(combos)), "presets must be distinguishable by curves + loop"


def test_stored_preset_names_a_table_row_by_its_curves_and_loop():
    for name, spec in st.PRESETS.items():
        want = None if name == "none" else name  # a cut has 0 bars: no curve stands for it
        assert st.stored_preset(spec.volume, spec.eq, spec.filter, spec.loop_beats) == want
    assert st.stored_preset("overlap", "three_band", "none", 4) is None
    assert st.stored_preset("fade_cut", "bass_swap_staged", "none", None) is None  # chosen by hand, not in the table


def test_vocabulary_matches_the_frontend():
    types_ts = (_TRANSITIONS / "types.ts").read_text(encoding="utf-8")
    for const, literal in (("PRESET_KEYS", st.Preset), ("VOLUME_CURVES", st.VolumeCurve),
                           ("EQ_CURVES", st.EqCurve), ("FILTER_CURVES", st.FilterCurve)):
        body = re.search(rf"export const {const} = \[(.*?)\] as const", types_ts, re.S).group(1)
        assert set(re.findall(r'"(\w+)"', body)) == set(get_args(literal)), const
    for const, value in (("BARS_MIN", st.BARS_MIN), ("BARS_MAX", st.BARS_MAX)):
        assert int(re.search(rf"export const {const} = (\d+)", types_ts).group(1)) == value


def test_preset_table_matches_frontend_fixture():
    """presets.json shape: {name: {volume_curve, eq_curve, filter_curve, bars, loop_beats}}."""
    if not PRESETS_JSON.is_file():
        pytest.skip("frontend/src/lib/transitions/presets.json not present yet")
    data = json.loads(PRESETS_JSON.read_text(encoding="utf-8"))
    expected = {
        name: {"volume_curve": s.volume, "eq_curve": s.eq, "filter_curve": s.filter,
               "bars": s.bars, "loop_beats": s.loop_beats}
        for name, s in st.PRESETS.items()
    }
    assert set(data) == set(expected)
    for name, fields in expected.items():
        assert {k: data[name].get(k) for k in fields} == fields, name
