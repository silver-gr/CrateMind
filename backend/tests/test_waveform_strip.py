"""The list's mini waveform: compaction of a hand-built CMWD v2 blob, and the read-only batch route."""
import base64
import importlib.util
import json
import math
import os
import shutil
import subprocess
import time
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


# The phase's strip file (S1). Tests without needs_ffmpeg replace ws.ffmpeg and never decode.
needs_ffmpeg = pytest.mark.skipif(not shutil.which('ffmpeg'), reason='UNKNOWN: no ffmpeg on PATH, so no strip was decoded')


def _strip(client, track_id):
    return client.get(f'/api/tracks/waveform-strips?ids={track_id}').json()[str(track_id)]


@needs_ffmpeg
def test_a_strip_file_gives_the_bytes_the_detail_file_would_give(client, tmp_path):
    from tests.conftest import make_wav
    from tests.test_audio import _add_track
    ws._stored.cache_clear()
    wav = make_wav(tmp_path / 'lib' / 'one.wav', seconds=2.0, freq_seed=3)
    a = _add_track(str(wav), 'wav')
    assert ws.make_strip_file(a, str(wav)) is True
    assert ws._strip_file(a).exists()
    assert not ws._cache_file(a).exists()         # the decode stayed in memory
    answer = _strip(client, a)
    _, detail = wd.get_or_compute_detail(a, str(wav))
    duration, strip = ws.compact(detail)
    assert base64.b64decode(answer['strip']) == strip
    assert answer['duration'] == round(duration, 3)


def test_a_valid_detail_file_is_reused_without_a_decode(stored, monkeypatch):
    a, _, first = stored
    monkeypatch.setattr(wd, '_decode', lambda *args, **kwargs: pytest.fail('decoded audio'))
    monkeypatch.setattr(ws, 'ffmpeg', lambda: None)
    assert ws.make_strip_file(a, str(first)) is True
    assert ws._read_strip(a)[3] == ws.compact(ws._cache_file(a).read_bytes())[1]


def test_the_route_serves_a_strip_file_without_a_detail_file(client, stored, tmp_path, monkeypatch):
    _, b, _ = stored
    second = tmp_path / 'lib' / 'two.wav'
    strip = bytes([100, 15]) * ws.COLUMNS
    ws._write_strip(b, wf._signature(second), (1.5, strip))
    monkeypatch.setattr(wd, '_decode', lambda *args, **kwargs: pytest.fail('decoded audio'))
    monkeypatch.setattr(wf, '_decode', lambda *args, **kwargs: pytest.fail('decoded audio'))
    assert _strip(client, b) == {'duration': 1.5, 'strip': base64.b64encode(strip).decode('ascii')}
    assert not ws._cache_file(b).exists()


def test_a_strip_file_of_an_older_file_version_is_none(client, stored, tmp_path):
    _, b, _ = stored
    second = tmp_path / 'lib' / 'two.wav'
    old = second.stat()
    ws._write_strip(b, wf._signature(second), (1.5, bytes([100, 15]) * ws.COLUMNS))
    os.utime(second, ns=(1, 1))
    new = second.stat()
    assert _strip(client, b) is None
    assert ws.current(b, new.st_size, new.st_mtime_ns) is False
    assert ws.current(b, old.st_size, old.st_mtime_ns) is True


def test_the_empty_marker_draws_nothing_and_never_falls_back(client, stored, tmp_path):
    a, b, first = stored
    second = tmp_path / 'lib' / 'two.wav'
    ws._write_strip(b, wf._signature(second), None)
    assert ws._strip_file(b).stat().st_size == 32
    assert _strip(client, b) is None
    stat = second.stat()
    assert ws.current(b, stat.st_size, stat.st_mtime_ns) is True
    assert _strip(client, a) is not None          # the valid detail file serves a strip ...
    ws._write_strip(a, wf._signature(first), None)
    assert _strip(client, a) is None              # ... until a current empty marker says there is nothing to draw


def test_a_strip_file_that_is_not_whole_or_of_this_version_is_none(db):
    track = 5
    file = ws._strip_file(track)
    file.parent.mkdir(parents=True, exist_ok=True)
    assert ws._read_strip(track) is None          # no file

    def header(magic=ws.STRIP_MAGIC, version=ws.STRIP_VERSION, columns=2, duration=1.0):
        return ws.STRIP_HEADER.pack(magic, version, columns, duration, 10, 20)

    good = header() + bytes(4)
    file.write_bytes(good)
    assert ws._read_strip(track) == (1.0, 10, 20, bytes(4))
    for raw in (good[:31],
                header(magic=b'XXXX') + bytes(4),
                header(version=ws.STRIP_VERSION + 1) + bytes(4),
                header(columns=ws.COLUMNS + 1) + bytes(2 * (ws.COLUMNS + 1)),
                header() + bytes(6),
                header(duration=math.nan) + bytes(4)):
        file.write_bytes(raw)
        assert ws._read_strip(track) is None, raw[:12]


@needs_ffmpeg
def test_making_a_strip_only_reads_the_audio_file(client, tmp_path):
    from tests.conftest import make_wav
    from tests.test_audio import _add_track
    wav = make_wav(tmp_path / 'lib' / 'one.wav', seconds=1.0, freq_seed=4)
    a = _add_track(str(wav), 'wav')

    def files():
        return {p for p in tmp_path.rglob('*') if p.is_file() and 'sqlite' not in p.name}
    before_files = files()
    before = (wav.read_bytes(), wav.stat().st_mtime_ns, wav.stat().st_ino)
    assert ws.make_strip_file(a, str(wav)) is True
    assert (wav.read_bytes(), wav.stat().st_mtime_ns, wav.stat().st_ino) == before
    assert files() - before_files == {ws._strip_file(a)}
    assert before_files <= files()


def test_no_strip_without_a_decoder_or_when_the_file_changes_while_read(client, tmp_path, monkeypatch):
    from tests.conftest import make_wav
    from tests.test_audio import _add_track
    wav = make_wav(tmp_path / 'lib' / 'one.wav', seconds=1.0, freq_seed=5)
    a = _add_track(str(wav), 'wav')
    monkeypatch.setattr(ws, 'ffmpeg', lambda: None)
    monkeypatch.setattr(wd, '_decode', lambda *args, **kwargs: pytest.fail('decoded audio'))
    assert ws.make_strip_file(a, str(wav)) is False
    assert not ws._strip_file(a).exists()
    monkeypatch.setattr(ws, 'ffmpeg', lambda: '/x/ffmpeg')
    monkeypatch.setattr(wd, '_decode', lambda *args: (os.utime(args[0], ns=(5, 5)), b'')[1])
    assert ws.make_strip_file(a, str(wav)) is False
    assert not ws._strip_file(a).exists()


def test_the_strip_inputs_are_the_method_now():
    from app.services import mp3_timing
    # when this fails: raise STRIP_VERSION, then update STRIP_INPUTS
    assert ws.STRIP_INPUTS == (wd.VERSION, wd.WIN, wd.HOP, wf.RATE, mp3_timing.TIMELINE,
                               ws.COLUMNS, ws.HUE_STEPS, ws.SAT_STEPS)


@pytest.mark.skipif(os.environ.get('STRIP_COST') != '1' or not shutil.which('ffmpeg'),
                    reason='UNKNOWN: the cost of one strip is measured only with STRIP_COST=1 and ffmpeg on PATH')
def test_the_cost_of_a_strip_for_a_seven_minute_track(client, tmp_path):
    from tests.test_audio import _add_track
    ffmpeg = shutil.which('ffmpeg')
    lib = tmp_path / 'lib'
    lib.mkdir()
    noise = ['-f', 'lavfi', '-i', 'anoisesrc=d=420:c=pink:r=44100:a=0.4', '-ac', '2']
    sources = {
        'pink-320.mp3': [*noise, '-c:a', 'libmp3lame', '-b:a', '320k'],
        'tones.flac': ['-f', 'lavfi', '-i', 'sine=f=55:d=420:r=44100', '-f', 'lavfi', '-i', 'sine=f=3000:d=420:r=44100',
                       '-filter_complex', 'amix=inputs=2', '-ac', '2', '-c:a', 'flac'],
        'pink-256.m4a': [*noise, '-c:a', 'aac', '-b:a', '256k'],
    }
    seconds = []
    for name, args in sources.items():
        out = lib / name
        subprocess.run([ffmpeg, '-nostdin', '-v', 'error', '-y', *args, str(out)],
                       stdin=subprocess.DEVNULL, check=True)
        track = _add_track(str(out), out.suffix[1:])
        start = time.perf_counter()
        assert ws.make_strip_file(track, str(out)) is True
        took = time.perf_counter() - start
        assert len(ws._read_strip(track)[3]) == 2 * ws.COLUMNS
        print(f'{name}: {took:.2f} s')
        seconds.append(took)
    mean = sum(seconds) / len(seconds)
    print(f'mean {mean:.2f} s, estimate for 4,400 tracks {mean * 2200 / 60:.0f} min')
    assert mean <= 5.0


# The phase (S2): selection, counts, stop and the wiring in analyze_all. No decode: ws.ffmpeg is replaced.
def _rows(db, *specs):
    from app.models import Track
    rows = []
    for path, fields in specs:
        row = Track(absolute_path=str(path), **fields)
        db.add(row)
        rows.append(row)
    db.commit()
    return rows


def test_the_selection_takes_reachable_tracks_without_a_current_strip(db, tmp_path, monkeypatch):
    from app.services import audio_analysis as aa
    from tests.conftest import make_wav
    monkeypatch.setattr(ws, 'ffmpeg', lambda: '/x/ffmpeg')
    lib = tmp_path / 'lib'
    files = {name: make_wav(lib / f'{name}.wav', seconds=0.2, freq_seed=i + 1)
             for i, name in enumerate(('here', 'kept', 'changed', 'garbage', 'lost', 'long', 'empty'))}
    here, kept, changed, garbage, gone, lost, long, empty = _rows(
        db, (files['here'], {}), (files['kept'], {}), (files['changed'], {}), (files['garbage'], {}),
        (lib / 'gone.wav', {}), (files['lost'], {'missing': True}),
        (files['long'], {'duration': ws.MAX_SECONDS + 1}), (files['empty'], {}))
    strip = (1.0, bytes([10, 0]) * ws.COLUMNS)
    ws._write_strip(kept.id, wf._signature(files['kept']), strip)
    ws._write_strip(changed.id, wf._signature(files['changed']), strip)
    os.utime(files['changed'], ns=(1, 1))
    ws._strip_file(garbage.id).write_bytes(b'junk')
    ws._write_strip(empty.id, wf._signature(files['empty']), None)
    expected = sorted([here.id, changed.id, garbage.id])
    assert aa._strip_targets(db, track_ids=None, limit=None) == expected
    assert aa._strip_targets(db, track_ids=[kept.id, changed.id], limit=None) == [changed.id]
    assert aa._strip_targets(db, track_ids=None, limit=1) == [expected[0]]
    monkeypatch.setattr(ws, 'ffmpeg', lambda: None)
    assert aa._strip_targets(db, track_ids=None, limit=None) == []


def test_the_phase_counts_made_unchanged_and_failed_files(db, monkeypatch):
    from app.models import Job
    from app.services import audio_analysis as aa
    monkeypatch.setattr(ws, 'ffmpeg', lambda: '/x/ffmpeg')
    monkeypatch.setattr(aa, '_source_path', lambda t: t.absolute_path)
    calls = []

    def fake(track_id, path):
        calls.append(path)
        if path == '/broken.wav':
            raise ValueError('audio decoding failed')
        return path == '/made.wav'
    monkeypatch.setattr(ws, 'make_strip_file', fake)
    tracks = _rows(db, ('/made.wav', {}), ('/changed.wav', {}), ('/broken.wav', {}))
    ids = [t.id for t in tracks]
    job = Job(kind='analyze')
    db.add(job)
    db.commit()
    assert aa.detect_strips(db, ids, job=job, done=5) == {'strips': 1, 'strips_failed': 1}
    assert job.processed == 8
    calls.clear()
    monkeypatch.setattr(aa, '_source_path', lambda t: None)
    assert aa.detect_strips(db, ids, job=job, done=5) == {'strips': 0, 'strips_failed': 0}
    assert job.processed == 8 and calls == []
    monkeypatch.setattr(aa, '_source_path', lambda t: t.absolute_path)
    monkeypatch.setattr(ws, 'ffmpeg', lambda: None)
    assert aa.detect_strips(db, ids, job=job, done=5) == {'strips': 0, 'strips_failed': 0}
    assert calls == []


def test_the_phase_stops_between_tracks_and_waits_for_the_decks(db, monkeypatch, tmp_path):
    from app.api import deck_rescue
    from app.services import audio_analysis as aa

    stop = tmp_path / 'plan.json.stop'
    monkeypatch.setattr(aa, '_stop_file', stop)
    monkeypatch.setattr(aa, '_workers', lambda: 1)
    monkeypatch.setattr(aa, 'PLAYBACK_POLL_S', 0.01)
    monkeypatch.setattr(aa, '_source_path', lambda t: t.absolute_path)
    monkeypatch.setattr(ws, 'ffmpeg', lambda: '/x/ffmpeg')
    events, playing = [], [True, True]
    monkeypatch.setattr(deck_rescue, 'deck_playing', lambda: bool(playing) and (events.append('deck') or playing.pop()))

    def make(track_id, path):
        events.append(path)
        stop.touch()                                            # «Διακοπή» while the first track is read
        return True

    monkeypatch.setattr(ws, 'make_strip_file', make)
    tracks = _rows(db, *((f'/{n}.wav', {}) for n in 'abc'))
    result = aa.detect_strips(db, [t.id for t in tracks])
    assert events == ['deck', 'deck', '/a.wav']                 # waited while a set played, then one track only
    assert result == {'strips': 1, 'strips_failed': 0}


def test_analyze_all_makes_the_strips_last_and_never_again_for_a_current_one(db, tmp_path, monkeypatch):
    from datetime import UTC, datetime

    from app.models import Job
    from app.services import audio_analysis as aa
    from tests.conftest import make_wav
    for name in ('_grid_targets', '_key_targets', '_loudness_targets', '_quality_targets', '_sound_targets'):
        monkeypatch.setattr(aa, name, lambda *a, **k: [])
    monkeypatch.setattr(aa, 'analyze_file', lambda *a, **k: pytest.fail('first pass ran'))
    monkeypatch.setattr(ws, 'ffmpeg', lambda: '/x/ffmpeg')
    calls = []

    def fake(track_id, path):
        calls.append((track_id, path))
        return True
    monkeypatch.setattr(ws, 'make_strip_file', fake)
    wav = make_wav(tmp_path / 'lib' / 'one.wav', seconds=0.2, freq_seed=1)
    now = datetime.now(UTC)
    track, _ = _rows(db, (wav, {'analyzed_at': now}), ('/nowhere.wav', {'analyzed_at': now}))
    job = Job(kind='analyze')
    db.add(job)
    db.commit()
    result = aa.analyze_all(db, only_unprocessed=True, local_only=True, job=job)
    assert (result['strips'], result['strips_failed']) == (1, 0)
    assert (job.total, job.processed) == (1, 1)
    assert calls == [(track.id, str(wav))]
    ws._write_strip(track.id, wf._signature(wav), (1.0, bytes([10, 0]) * ws.COLUMNS))
    monkeypatch.setattr(aa, 'analyze_file', lambda path, **_: aa.AnalysisResult(bpm=140.0, key='8A'))
    result = aa.analyze_all(db, force=True, local_only=True)
    assert calls == [(track.id, str(wav))]
    assert result['strips'] == 0


def test_the_job_message_names_the_list_waveforms():
    from app.jobs.worker import _grid_note
    assert _grid_note({'sounds': 4, 'families': 18, 'strips': 3}) == ', sounds 4, families 18, waveforms 3'
    assert _grid_note({'strips': 0, 'strips_failed': 2}) == ', phase failures 2'
    assert _grid_note({'strips': 5, 'quality_failed': 1, 'strips_failed': 1}) == ', waveforms 5, phase failures 2'
