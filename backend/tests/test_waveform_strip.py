"""The list's mini waveform: compaction of a hand-built CMWD v2 blob, and the read-only batch route."""
import base64
import importlib.util
import json
import os
import shutil
from pathlib import Path

import numpy as np
import pytest

from app.services import waveform as wf
from app.services import waveform_detail as wd
from app.services import waveform_strip as ws


def blob(rms, red, green, blue, peak=None, duration=60.0, digest=b'\0' * 16):
    frames = len(rms)
    peak = rms if peak is None else peak
    planes = np.array([rms, peak, red, green, blue], np.uint8).reshape(5, frames)
    return wd.encode(frames, duration, digest, planes)


def columns(strip: bytes):
    raw = np.frombuffer(strip, np.uint8)
    return raw[0::2], raw[1::2] >> 3, raw[1::2] & 7


def test_a_steady_pure_colour_gives_its_level_hue_and_full_saturation():
    n = 1200
    duration, strip = ws.compact(blob([128] * n, [255] * n, [0] * n, [0] * n, duration=61.5))
    assert duration == 61.5
    assert len(strip) == 2 * ws.COLUMNS <= 300
    level, hue, sat = columns(strip)
    assert set(level) == {128} and set(hue) == {0} and set(sat) == {ws.SAT_STEPS}
    # Green is a third of the wheel: step round(32 / 3) = 11.
    _, strip = ws.compact(blob([200] * n, [0] * n, [255] * n, [0] * n))
    level, hue, sat = columns(strip)
    assert set(level) == {200} and set(hue) == {11} and set(sat) == {7}


def test_columns_follow_time_and_pool_level_as_mean_square():
    n = 2400
    rms = np.r_[np.zeros(n // 2), np.full(n // 2, 255)].astype(np.uint8)
    _, strip = ws.compact(blob(rms, [255] * n, [0] * n, [0] * n))
    level, _, _ = columns(strip)
    assert list(level[:60]) == [0] * 60 and list(level[60:]) == [255] * 60
    # One column of frames 0 and 200 alternating: sqrt(mean(0, 200²)) = 141.4.
    _, strip = ws.compact(blob(np.tile([0, 200], 600).astype(np.uint8), [255] * 1200, [0] * 1200, [0] * 1200))
    assert set(columns(strip)[0]) == {141}


def test_quiet_grey_frames_count_as_white_and_loud_frames_weigh_more():
    n = 1200
    # Level 0.02 after the grey is taken back: too quiet to tell the hue, so white (saturation 0).
    grey = int(round(255 * (.2 + .8 * .02)))
    _, strip = ws.compact(blob([90] * n, [grey] * n, [grey - 1] * n, [grey - 1] * n))
    assert set(columns(strip)[2]) == {0}
    # Red at RMS 250 beside blue at RMS 10 in each column: the column reads red.
    red = np.tile([255, 0], n // 2).astype(np.uint8)
    blue = np.tile([0, 255], n // 2).astype(np.uint8)
    rms = np.tile([250, 10], n // 2).astype(np.uint8)
    _, strip = ws.compact(blob(rms, red, np.zeros(n, np.uint8), blue))
    level, hue, sat = columns(strip)
    assert set(hue) == {0} and min(sat) >= 6   # red (a hair toward magenta rounds back to step 0)


def test_a_short_track_gives_one_column_per_frame_and_a_bad_blob_none():
    _, strip = ws.compact(blob([10, 20, 30], [255] * 3, [0] * 3, [0] * 3))
    assert list(columns(strip)[0]) == [10, 20, 30]
    good = blob([1] * 10, [0] * 10, [0] * 10, [0] * 10)
    assert ws.compact(b'XXXX' + good[4:]) is None
    assert ws.compact(good[:-1]) is None
    assert ws.compact(b'') is None


@pytest.fixture
def stored(client, tmp_path):
    """Two tracks with audio files; only the first has a stored detail waveform for its file as it is now."""
    from tests.conftest import make_wav
    from tests.test_audio import _add_track
    ws._stored.cache_clear()
    first = make_wav(tmp_path / 'lib' / 'one.wav', seconds=1.0, freq_seed=1)
    second = make_wav(tmp_path / 'lib' / 'two.wav', seconds=1.0, freq_seed=2)
    a, b = _add_track(str(first), 'wav'), _add_track(str(second), 'wav')
    signature = wf._signature(first)
    n = 600
    data = blob([100] * n, [0] * n, [255] * n, [0] * n, duration=1.0, digest=wd._digest(signature, wd._lead_in(first, signature)))
    (wf._cache_dir() / f'{a}-detail-v{wd.VERSION}.bin').write_bytes(data)
    return a, b, first


def test_route_serves_stored_strips_only(client, stored, monkeypatch):
    a, b, _ = stored
    # Nothing may be decoded on this route.
    monkeypatch.setattr(wd, '_decode', lambda *args, **kwargs: pytest.fail('decoded audio'))
    monkeypatch.setattr(wf, '_decode', lambda *args, **kwargs: pytest.fail('decoded audio'))
    body = client.get(f'/api/tracks/waveform-strips?ids={a},{b},99999,{a}').json()
    assert set(body) == {str(a), str(b)}          # the unknown id is left out, the repeated one answered once
    assert body[str(b)] is None                   # a track without a stored waveform
    strip = base64.b64decode(body[str(a)]['strip'])
    assert body[str(a)]['duration'] == 1.0 and len(strip) == 2 * ws.COLUMNS
    assert set(columns(strip)[0]) == {100}
    assert client.get('/api/tracks/waveform-strips?ids=').json() == {}


def test_route_refuses_bad_ids_and_more_than_the_limit(client):
    assert client.get('/api/tracks/waveform-strips?ids=1,x').status_code == 422
    too_many = ','.join(str(i) for i in range(ws.MAX_IDS + 1))
    assert client.get(f'/api/tracks/waveform-strips?ids={too_many}').status_code == 422
    assert client.get('/api/tracks/waveform-strips?ids=' + ','.join(str(i) for i in range(ws.MAX_IDS))).status_code == 200


def test_a_stored_waveform_of_an_older_file_version_or_a_missing_file_is_none(client, stored):
    a, _, first = stored
    os.utime(first, ns=(1, 1))                    # the file changed since the waveform was stored
    assert client.get(f'/api/tracks/waveform-strips?ids={a}').json() == {str(a): None}
    first.unlink()                                # the file is away
    assert client.get(f'/api/tracks/waveform-strips?ids={a}').json() == {str(a): None}


TWINS = Path(__file__).parent / 'fixtures' / 'twins'
VECTORS = json.loads((TWINS / 'wave_strip_vectors.json').read_text(encoding='utf-8'))


def test_the_twin_vectors_are_what_their_script_writes():
    spec = importlib.util.spec_from_file_location('make_wave_strip_vectors', TWINS / 'make_wave_strip_vectors.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.render() == (TWINS / 'wave_strip_vectors.json').read_text(encoding='utf-8')


@pytest.mark.parametrize('case', VECTORS['cases'], ids=lambda c: c['name'])
def test_compact_gives_the_twin_vectors(case):
    """The frontend's decodeStrip reads the same strips (frontend/tests/waveStrip.test.ts)."""
    duration, strip = ws.compact(base64.b64decode(case['blob']))
    assert duration == case['duration']
    assert base64.b64encode(strip).decode('ascii') == case['strip']
    level, hue, sat = columns(strip)
    assert (list(level), list(hue), list(sat)) == (case['level'], case['hue'], case['sat'])


def test_a_blob_with_no_finite_positive_duration_is_none():
    for duration in (float('nan'), float('inf'), 0.0, -1.0):
        assert ws.compact(blob([1] * 10, [0] * 10, [0] * 10, [0] * 10, duration=duration)) is None


def test_the_stored_file_is_where_the_detail_route_keeps_it(client):
    assert ws._cache_file(7) == wf._cache_dir() / f'7-detail-v{wd.VERSION}.bin'


def test_a_track_without_a_stored_file_never_reaches_the_music_or_creates_a_folder(client, tmp_path, monkeypatch):
    from tests.test_audio import _add_track
    folder = ws._cache_file(1).parent
    if folder.exists():
        shutil.rmtree(folder)
    track = _add_track(str(tmp_path / 'away' / 'gone.wav'), 'wav')
    monkeypatch.setattr(wd, '_resolve', lambda *args: pytest.fail('resolved the audio path'))
    assert client.get(f'/api/tracks/waveform-strips?ids={track}').json() == {str(track): None}
    assert not folder.exists()


def test_a_passing_read_error_is_not_kept(client, stored, monkeypatch):
    a, _, _ = stored
    real = Path.read_bytes
    failing = {'on': True}

    def read_bytes(self):
        if failing['on'] and self.name.endswith('.bin'):
            raise OSError(24, 'Too many open files')
        return real(self)
    monkeypatch.setattr(Path, 'read_bytes', read_bytes)
    assert client.get(f'/api/tracks/waveform-strips?ids={a}').json() == {str(a): None}
    failing['on'] = False
    assert client.get(f'/api/tracks/waveform-strips?ids={a}').json()[str(a)] is not None


def test_a_stored_file_over_the_size_limit_is_never_read(client, stored, monkeypatch):
    a, _, _ = stored
    monkeypatch.setattr(wd, 'MAX_BYTES', wd.HEADER.size + 10)
    monkeypatch.setattr(Path, 'read_bytes', lambda self: pytest.fail('read an oversized file'))
    assert client.get(f'/api/tracks/waveform-strips?ids={a}').json() == {str(a): None}
