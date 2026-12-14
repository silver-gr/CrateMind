"""Arrangement changes over an unchanged kick, from synthetic audio only."""
import numpy as np
import pytest

from app.services import beatgrid_detect as bd
from app.services import track_structure as ts


def _audio(bpm=140, seed=7, gain=1.0):
    """Eight bars of intro, 32 of kick, eight of outro. A quiet offbeat hat moves, then a lead comes in."""
    rng = np.random.default_rng(seed)
    times = 0.25 + np.arange(193) * (60 / bpm)
    rate = bd.SAMPLE_RATE
    audio = rng.normal(0, 0.001, int((times[-1] + 0.25) * rate))
    t = np.arange(int(0.18 * rate)) / rate
    kick = 0.75 * np.sin(2 * np.pi * 55 * t) * np.exp(-t * 21)
    click = 0.18 * rng.normal(size=t.size) * np.exp(-t * 700)
    for i, beat in enumerate(times[:-1]):
        start = round(beat * rate)
        hit = click + (kick if 32 <= i < 160 else 0)
        if 96 <= i < 112:
            hit = hit + 0.055 * np.sin(2 * np.pi * 730 * t) * np.exp(-t * 10)
        audio[start:start + t.size] += hit * rng.uniform(0.94, 1.06)
        if 64 <= i < 128:
            at = round((beat + (0.5 if i < 80 else 0.25) * 60 / bpm) * rate)
            hat = np.diff(rng.normal(size=t.size + 2), n=2) * np.exp(-t * 65)
            audio[at:at + t.size] += 0.022 * hat
    return (gain * audio).astype(np.float32), times


def _changes(structure):
    return [(c.offset_beats, c.kind) for s in structure.sections for c in s.changes]


@pytest.mark.parametrize("bpm,seed,gain", [(140, 7, 1.0), (123, 51, 0.35), (156, 42, 0.7)])
def test_sustained_changes_over_the_same_kick(bpm, seed, gain):
    audio, times = _audio(bpm, seed, gain)
    s = ts.detect_structure(bd.band_energies(audio), times, downbeat=0)
    assert [(sec.beats, sec.bass) for sec in s.sections] == [(32, False), (128, True), (32, False)]
    assert s.sections[1].role == "groove"
    assert s.anchors == (round(float(times[32]), 3),)
    assert _changes(s) == [(32, "high_up"), (48, "pattern"), (64, "mid_up"), (80, "mid_down"), (96, "high_down")]


def _measured(power, *, downbeat=0, gap=None):
    """The bass path sees a common intro and outro. Power supplies the actual arrangement."""
    n = len(power)
    low = np.full((8, n), 2.0)
    low[0, 32:-32] = 5.0
    if gap:
        low[0, slice(*gap)] = 2.0
    times = np.arange(n) * 0.4
    plain = ts.structure_from_beats(low, times, downbeat)
    measured = ts.structure_from_beats(low, times, downbeat, power=power)
    assert (plain.quality, plain.anchors, plain.phrases, plain.fills) == (
        measured.quality, measured.anchors, measured.phrases, measured.fills)
    assert [(s.beats, s.bass, s.kind, s.level) for s in plain.sections] == [
        (s.beats, s.bass, s.kind, s.level) for s in measured.sections]
    return measured


def _groove():
    power = np.ones((256, 3, 4))
    power[:, 0] *= 12
    power[:, 2, 2] *= 4
    return power


def test_a_stripped_back_passage_and_return_over_the_same_kick():
    power = _groove()
    power[96:160, 1:] *= 0.15
    s = _measured(power)
    assert [(c.start_s, c.offset_beats, c.role) for c in s.sections[1].changes] == [
        (38.4, 64, "breakdown"), (64.0, 128, "drop")]
    assert s.anchors == (12.8,)


def test_treble_build_over_a_break_leaves_the_measured_return_where_it_was():
    power = _groove()
    power[96:160, 1:] *= 0.15
    power[128:160, 2] *= np.exp(np.repeat(np.linspace(0, 2, 8), 4))[:, None]
    s = _measured(power, gap=(96, 160))
    assert [section.role for section in s.sections] == ["", "groove", "breakdown", "drop", ""]
    assert s.sections[2].changes == (ts.Change(51.2, 32, "high_up", "buildup"),)
    assert s.anchors == (12.8, 64.0)


def test_a_one_band_change_is_detail_even_at_an_unusual_bar_with_a_shifted_grid():
    power = _groove()
    power[87:151, 2] *= 2.0
    s = _measured(power, downbeat=-1)
    assert [(c.start_s, c.kind, c.role) for c in s.sections[1].changes] == [
        (34.8, "high_up", "groove"), (60.4, "high_down", "groove")]


@pytest.mark.parametrize("event", ["fill", "gain", "ramp", "alternate", "uneven", "near-edge", "noise"])
def test_short_and_unstable_events_do_not_split_the_groove(event):
    power = _groove()
    if event == "fill":
        power[96:108, 1:] *= 30
    elif event == "gain":
        power[96:160] *= 5
    elif event == "ramp":
        power[:, 2] *= np.exp(np.linspace(0, 4, len(power)))[:, None]
    elif event == "alternate":
        power[np.arange(len(power)) % 16 < 8, 2] *= 8
    elif event == "uneven":
        power[::2, 1] *= 4
    elif event == "near-edge":
        power[40:216, 1:] *= 5
    else:
        power *= np.random.default_rng(591).uniform(0.7, 1.3, power.shape)
    assert _changes(_measured(power)) == []


def test_storage_and_both_reads_keep_roles_but_omit_missing_fields(client):
    from sqlmodel import Session

    from app.db import get_engine
    from app.models import Track
    from app.services.audio_analysis import _store_structure

    power = _groove()
    power[16:32, 2] *= 5
    power[96:160, 1:] *= 0.15
    with Session(get_engine()) as db:
        track = Track(absolute_path="/synthetic/parts.wav")
        db.add(track)
        db.flush()
        tid = track.id
        _store_structure(db, tid, _measured(power))
        db.commit()
    data = client.get(f"/api/tracks/{tid}/structure").json()
    assert data["version"] == ts.VERSION
    intro, groove, outro = data["sections"]
    assert intro["changes"] == [{"start_s": 6.4, "offset_beats": 16, "kind": "high_up"}]
    assert groove["role"] == "groove"
    assert [c["role"] for c in groove["changes"]] == ["breakdown", "drop"]
    assert "role" not in outro and "changes" not in outro
    assert all("entrance_drop" not in section for section in data["sections"])
    assert client.get(f"/api/tracks/structures?ids={tid}").json()[str(tid)]["sections"] == data["sections"]


@pytest.mark.parametrize("bpm", [118, 127, 132, 142, 150, 155, 167, 174, 193])
def test_change_timing_with_a_grid_detected_from_audio(bpm):
    """Separate seeds. Timing is independent of whether a quiet hat reads as level or pattern."""
    audio, expected = _audio(bpm, 820 + bpm, 0.65)
    grid, bands = bd.detect_with_bands(audio, bpm)
    assert grid is not None and grid.confidence >= bd.MIN_CONFIDENCE and grid.beats is None
    n = int(len(audio) / bd.SAMPLE_RATE * grid.bpm / 60)
    times = grid.anchor_s + np.arange(n) * 60 / grid.bpm
    s = ts.detect_structure(bands, times, downbeat=0)
    actual = [c.start_s for section in s.sections for c in section.changes]
    assert actual == pytest.approx(expected[[64, 80, 96, 112, 128]], abs=0.02)
