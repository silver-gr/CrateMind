"""File quality («Ποιότητα», services/audio_quality.py): the clipping counter, the bandwidth reading, the verdict,
the analysis phase, the scanner's reset, the search tokens and, where ffmpeg is installed, hand-built files encoded
and transcoded here (in tmp_path; never a real music file)."""
from __future__ import annotations

import shutil
import subprocess
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pytest
from sqlmodel import select

from app.models import Job, Track
from app.services import audio_analysis as aa
from app.services import audio_quality as aq
from app.services import search
from tests.conftest import make_wav

# ── the clipping counter ─────────────────────────────────────────────────────────────────────────────────────────


def _count(blocks: list[np.ndarray]) -> int:
    runs = aq._Runs()
    for block in blocks:
        runs.feed(block)
    return runs.close()


def _stereo(left: list[float], right: list[float] | None = None) -> np.ndarray:
    return np.stack([np.array(left, np.float32), np.array(right if right is not None else [0.0] * len(left), np.float32)], axis=1)


def test_a_run_of_full_scale_samples_counts_once_from_its_length():
    run = [1.0] * aq.CLIP_RUN
    assert _count([_stereo([0.1, *run, 0.1])]) == 1
    assert _count([_stereo([0.1, *run[:-1], 0.1])]) == 0                      # one sample short
    assert _count([_stereo([0.1, *[-1.0] * aq.CLIP_RUN, 0.2, *run])]) == 2   # negative full scale counts too
    assert _count([_stereo([0.1] * 6, [0.1, *run, 0.1])]) == 1               # the right channel alone


def test_a_run_split_across_two_blocks_counts_once():
    half = aq.CLIP_RUN // 2
    first, second = _stereo([0.2, *[1.0] * half]), _stereo([*[1.0] * (aq.CLIP_RUN - half), 0.3])
    assert _count([first, second]) == 1
    # a run that ends exactly at a block's end and is closed by the next block's first sample
    assert _count([_stereo([0.0, *[1.0] * aq.CLIP_RUN]), _stereo([0.0, 0.0])]) == 1
    # and one still open when the audio ends
    assert _count([_stereo([0.0, *[1.0] * aq.CLIP_RUN])]) == 1
    # a block with no hot sample closes the open run
    assert _count([_stereo([0.0, *[1.0] * aq.CLIP_RUN]), _stereo([0.0] * 3), _stereo([1.0] * aq.CLIP_RUN)]) == 2


def test_samples_just_under_the_level_never_count():
    assert _count([_stereo([aq.CLIP_LEVEL - 0.002] * 50)]) == 0


# ── the bandwidth reading ────────────────────────────────────────────────────────────────────────────────────────


def _bands(sample_rate: int, wall_hz: float | None, slope_db_per_khz: float = 0.0, floor_db: float = -150.0) -> np.ndarray:
    count = aq.FRAME // 2 // aq.BAND_BINS
    hz = (np.arange(count) + 0.5) * sample_rate / aq.FRAME * aq.BAND_BINS
    level = -40.0 - slope_db_per_khz * hz / 1000
    if wall_hz is not None:
        level = np.where(hz < wall_hz, level, floor_db)
    return np.maximum(level, floor_db)


def test_a_brick_wall_is_read_to_within_one_band_with_a_deep_edge():
    band = 44100 / aq.FRAME * aq.BAND_BINS
    for wall in (16000, 17000, 19500, 20500):
        found, cliff = aq.cutoff(_bands(44100, wall), 44100)
        assert abs(found - wall) <= band + 1
        assert cliff > 60


def test_a_full_band_spectrum_and_a_slow_roll_off_have_no_wall():
    assert aq.cutoff(_bands(44100, None, slope_db_per_khz=2.0), 44100) == (None, None)
    assert aq.cutoff(_bands(44100, None, slope_db_per_khz=6.0), 44100) == (None, None)   # 100 dB down by 22 kHz


def test_one_stray_tone_above_the_wall_does_not_move_it():
    spectrum = _bands(44100, 16000)
    spectrum[230] = -50.0                      # one band near 19.8 kHz
    found, _ = aq.cutoff(spectrum, 44100)
    assert 15900 < found < 16100


def test_a_dip_between_two_loud_regions_is_no_wall():
    spectrum = _bands(44100, None)
    spectrum[150:160] = -120.0                 # 13 to 13.8 kHz, then the music again
    assert aq.cutoff(spectrum, 44100) == (None, None)


def test_silence_has_no_reading():
    assert aq._spectrum([], []) is None
    flat = np.full(aq.FRAME // 2 // aq.BAND_BINS, -150.0)
    assert aq.cutoff(flat, 44100) == (None, None)


def test_a_very_high_sample_rate_reads_a_wall_without_wrapping():
    # At 384 kHz a band is 750 Hz wide: "1 kHz down" from a wall near 9 kHz falls under the first band.
    for rate, wall in ((96000, 20_000), (384000, 9_000), (384000, 20_000)):
        found, cliff = aq.cutoff(_bands(rate, wall), rate)
        band = rate / aq.FRAME * aq.BAND_BINS
        assert found is not None and abs(found - wall) <= band + 1 and np.isfinite(cliff) and cliff > 60


# ── the verdict ──────────────────────────────────────────────────────────────────────────────────────────────────


def _claim(codec="mp3", kbps=320, lossless=False):
    return {"codec": codec, "lossless": lossless, "kbps": None if lossless else kbps, "sample_rate": 44100,
            "bits": 24 if lossless else None, "channels": 2, "duration": 400.0}


def _found(cutoff_hz=None, clips=0.0, errors=0, seconds=400.0):
    return {"cutoff_hz": cutoff_hz, "cliff_db": 80.0 if cutoff_hz else None, "clips_per_min": clips,
            "errors": errors, "seconds": seconds}


def test_the_honest_walls_follow_the_encoder_table():
    assert aq.honest_wall(128) == aq.ENCODER_WALLS[128]
    assert aq.honest_wall(320) == aq.ENCODER_WALLS[320]
    assert aq.ENCODER_WALLS[192] < aq.honest_wall(224) < aq.ENCODER_WALLS[256]
    assert aq.honest_wall(500) == aq.ENCODER_WALLS[320]           # past the table: its last point
    assert aq.honest_wall(16) == aq.ENCODER_WALLS[32]             # and under it, its first


def test_an_honest_low_bit_rate_under_128_is_low_not_a_transcode():
    # LAME's walls under 128 kbps (measured in review pass 1); an AAC at 96 kbps with a 15 kHz wall is honest.
    for kbps in (32, 64, 96, 112):
        assert aq.verdict(_claim(kbps=kbps), _found(aq.ENCODER_WALLS[kbps])) == "low"
    assert aq.verdict(_claim("aac", kbps=96), _found(14_987)) == "low"
    assert aq.verdict(_claim(kbps=126), _found(15_762)) == "low"
    assert aq.verdict(_claim(kbps=96), _found(aq.ENCODER_WALLS[48])) == "transcode"   # a 96 made from a 48


def test_a_file_sampled_at_32_khz_or_less_is_low_and_never_a_lossless_transcode():
    wav22 = {**_claim("pcm_s16le", lossless=True), "sample_rate": 22050}
    assert aq.verdict(wav22, _found(None)) == "low"                 # no wall inside, but nothing above 11 kHz
    assert aq.verdict(wav22, _found(10_500)) == "low"               # the resampler's own wall, not a lossy one
    wav32 = {**_claim("pcm_s16le", lossless=True), "sample_rate": 32000}
    assert aq.verdict(wav32, _found(None)) == "ok"                  # 16 kHz of band, the low line itself
    assert aq.verdict(wav32, _found(15_000)) == "low"


def test_a_320_with_a_128_wall_is_a_transcode_and_an_honest_one_is_ok():
    assert aq.verdict(_claim(kbps=320), _found(aq.ENCODER_WALLS[128])) == "transcode"
    assert aq.verdict(_claim(kbps=320), _found(aq.ENCODER_WALLS[320])) == "ok"
    assert aq.verdict(_claim(kbps=320), _found(None)) == "ok"                       # no wall: full band
    assert aq.verdict(_claim(kbps=256), _found(aq.ENCODER_WALLS[256] - aq.TRANSCODE_MARGIN_HZ + 50)) == "ok"
    assert aq.verdict(_claim(kbps=256), _found(aq.ENCODER_WALLS[256] - aq.TRANSCODE_MARGIN_HZ - 50)) == "transcode"


def test_a_lossless_file_with_a_lossy_wall_is_a_transcode():
    wav = _claim("pcm_s16le", lossless=True)
    assert aq.verdict(wav, _found(aq.ENCODER_WALLS[128])) == "transcode"
    assert aq.verdict(wav, _found(aq.LOSSLESS_WALL_HZ - 1)) == "transcode"
    assert aq.verdict(wav, _found(aq.LOSSLESS_WALL_HZ)) == "ok"
    assert aq.verdict(wav, _found(None)) == "ok"


def test_an_honest_low_bit_rate_is_low_not_a_transcode():
    assert aq.verdict(_claim(kbps=128), _found(aq.ENCODER_WALLS[128])) == "low"
    assert aq.verdict(_claim("aac", kbps=128), _found(16_500)) == "low"
    assert aq.verdict(_claim(kbps=aq.LOW_KBPS), _found(aq.ENCODER_WALLS[192])) == "ok"
    assert aq.verdict(_claim("pcm_s24le", lossless=True), _found(None)) == "ok"


def test_the_worst_verdict_wins():
    assert aq.verdict(_claim(), _found(aq.ENCODER_WALLS[128], clips=500, errors=3)) == "damaged"
    assert aq.verdict(_claim(), _found(aq.ENCODER_WALLS[128], clips=500)) == "transcode"
    assert aq.verdict(_claim(kbps=128), _found(aq.ENCODER_WALLS[128], clips=aq.CLIPPED_PER_MIN)) == "clipped"
    assert aq.verdict(_claim(), _found(None, clips=aq.CLIPPED_PER_MIN - 0.1)) == "ok"
    assert aq.verdict(_claim(), _found(None, seconds=aq.MIN_SECONDS - 1)) == "unknown"
    assert aq.verdict(_claim(), {**_found(None), "music": False}) == "unknown"


def test_store_writes_every_column_and_an_unreadable_file_is_damaged():
    track = Track(absolute_path="/x.mp3")
    aq.store(track, {"claim": _claim(kbps=320), "measurement": _found(16_538, clips=2.5)})
    assert (track.quality, track.quality_cutoff_hz, track.quality_kbps, track.quality_clips, track.quality_errors,
            track.quality_method) == ("transcode", 16_538, 320, 2.5, 0, aq.METHOD)
    assert track.quality_measured_at is not None
    aq.store(track, None)
    assert (track.quality, track.quality_cutoff_hz, track.quality_kbps) == ("damaged", None, None)


def test_the_bookkeeping_columns_stay_out_of_the_payload():
    dumped = Track(absolute_path="/x.mp3", quality="ok", quality_method=1, quality_measured_at=datetime.now(UTC)).model_dump()
    assert dumped["quality"] == "ok"
    assert "quality_method" not in dumped and "quality_measured_at" not in dumped


def test_the_verdicts_are_the_frontends():
    text = (Path(__file__).resolve().parents[2] / "frontend/src/lib/fileQuality.ts").read_text(encoding="utf-8")
    listed = text.split("QUALITY_VERDICTS = [", 1)[1].split("]", 1)[0]
    assert [word.strip().strip('"') for word in listed.split(",") if word.strip()] == list(aq.VERDICTS)


# ── the analysis phase ───────────────────────────────────────────────────────────────────────────────────────────


@pytest.fixture
def measured(monkeypatch):
    calls = []

    def fake(path):
        calls.append(path)
        if "broken" in path:
            raise RuntimeError("ffmpeg timed out")
        if "unreadable" in path:
            raise aq.Unreadable("no audio stream")
        return {"claim": _claim(kbps=320), "measurement": _found(16_538)}

    monkeypatch.setattr(aa.audio_quality, "measure", fake)
    for name in ("_grid_targets", "_key_targets", "_loudness_targets", "_sound_targets", "_strip_targets"):
        monkeypatch.setattr(aa, name, lambda *a, **k: [])
    monkeypatch.setattr(aa, "analyze_file", lambda path, **_: pytest.fail("first pass ran"))
    return calls


def _tracks(db, *paths, **fields):
    rows = [Track(absolute_path=str(path), analyzed_at=datetime.now(UTC), **fields) for path in paths]
    for row in rows:
        db.add(row)
    db.commit()
    return rows


def test_the_phase_measures_each_track_once_and_stores_only_quality(db, measured, tmp_path):
    unreadable = tmp_path / "unreadable.mp3"
    unreadable.write_bytes(b"not audio")                       # the file is there: stored as damaged
    away = tmp_path / "away/unreadable.mp3"                    # not there: not stored, tried again
    fine, broken, bad, gone = _tracks(db, "/fine.mp3", "/broken.mp3", unreadable, away)
    done, missing = _tracks(db, "/done.mp3")[0], _tracks(db, "/missing.mp3", missing=True)[0]
    done.quality, done.quality_method, done.quality_measured_at = "ok", aq.METHOD, datetime.now(UTC)
    db.add(done)
    db.commit()
    job = Job(kind="analyze")
    db.add(job)
    db.commit()

    result = aa.analyze_all(db, only_unprocessed=True, local_only=True, job=job)

    assert sorted(measured) == sorted(["/fine.mp3", "/broken.mp3", str(unreadable), str(away)])
    assert (result["quality"], result["quality_failed"]) == (2, 2)
    assert (job.total, job.processed) == (4, 4)
    for row in (fine, broken, bad, gone, done, missing):
        db.refresh(row)
    assert (fine.quality, fine.quality_cutoff_hz, fine.quality_kbps) == ("transcode", 16_538, 320)
    assert (fine.loudness_measured_at, fine.analysis_error) == (None, None)        # nothing else written
    assert bad.quality == "damaged"
    assert broken.quality_measured_at is None and gone.quality_measured_at is None   # tried again next run
    assert (done.quality, missing.quality_measured_at) == ("ok", None)

    measured.clear()
    aa.analyze_all(db, only_unprocessed=True, local_only=True)
    assert sorted(measured) == sorted(["/broken.mp3", str(away)])


def test_an_older_method_is_measured_again_and_force_takes_everything(db, measured):
    a, b = _tracks(db, "/a.mp3", "/b.mp3")
    a.quality, a.quality_method, a.quality_measured_at = "ok", aq.METHOD, datetime.now(UTC)
    b.quality, b.quality_method, b.quality_measured_at = "ok", aq.METHOD - 1, datetime.now(UTC)
    db.add(a)
    db.add(b)
    db.commit()
    assert aa._quality_targets(db, force=False, track_ids=None, limit=None) == [b.id]
    assert aa._quality_targets(db, force=True, track_ids=[a.id], limit=None) == [a.id]


def test_the_job_message_names_the_quality_checks():
    from app.jobs.worker import _grid_note

    assert _grid_note({"loudness": 5, "quality": 7, "quality_failed": 1}) == ", loudness 5, quality 7, phase failures 1"


# ── the scanner forgets a verdict when the file changes ─────────────────────────────────────────────────────────


def test_a_changed_file_is_measured_again(db, tmp_path):
    import os

    from app.services import scanner

    lib = tmp_path / "lib"
    a = make_wav(lib / "a.wav", seconds=2.0, freq_seed=1)
    scanner.scan(db, [lib])
    row = db.exec(select(Track)).one()
    row.quality, row.quality_cutoff_hz, row.quality_method, row.quality_measured_at = "transcode", 16_538, 1, datetime.now(UTC)
    db.add(row)
    db.commit()
    scanner.scan(db, [lib])                                    # unchanged: kept
    db.refresh(row)
    assert row.quality == "transcode"
    make_wav(a, seconds=2.0, freq_seed=2)                      # a better copy put in the same place
    os.utime(a, (a.stat().st_atime, a.stat().st_mtime + 5))
    scanner.scan(db, [lib])
    db.refresh(row)
    assert (row.quality, row.quality_cutoff_hz, row.quality_measured_at) == (None, None, None)


# ── search ───────────────────────────────────────────────────────────────────────────────────────────────────────


def test_quality_and_cutoff_tokens(db):
    now = datetime.now(UTC)
    rows = {}
    for name, verdict, wall in (("ok", "ok", None), ("tc", "transcode", 16_100), ("clip", "clipped", 20_069),
                                ("low", "low", 16_624), ("dmg", "damaged", None), ("unk", "unknown", None)):
        rows[name] = Track(absolute_path=f"/{name}.mp3", file_name=f"{name}.mp3", quality=verdict, sample_rate=44100,
                           quality_cutoff_hz=wall, quality_method=1, quality_measured_at=now)
    rows["new"] = Track(absolute_path="/new.mp3", file_name="new.mp3")
    for row in rows.values():
        db.add(row)
    db.commit()

    def names(query):
        found = set(search.ids(db, query))
        return {name for name, row in rows.items() if row.id in found}

    assert names("quality:transcode") == {"tc"}
    assert names("quality:transcode,clipped") == {"tc", "clip"}
    assert names("quality:suspect") == {"tc", "clip", "low", "dmg"}
    assert names("quality:unmeasured") == {"new"}
    assert names("quality:ok") == {"ok"}
    assert names("-quality:ok") == {"tc", "clip", "low", "dmg", "unk", "new"}     # the unmeasured one is kept
    assert names("quality:nonsense") == set()
    assert names("cutoff:17-") == {"tc", "low"}
    assert names("cutoff:17") == {"low"}                         # 16.5 to 17.5 kHz
    assert names("cutoff:19.5+") == {"clip", "ok"}               # a full-band file reads at half its rate, 22.05 kHz
    assert names("cutoff:22") == {"ok"}
    assert names("-cutoff:17-") == {"ok", "clip", "dmg", "unk", "new"}
    order = [track.id for track in search.search(db, "cutoff:1+ sort:cutoff")]
    assert order == [rows["tc"].id, rows["low"].id, rows["clip"].id, rows["ok"].id]
    order = [track.id for track in search.search(db, "sort:-cutoff")][:4]
    assert order == [rows["ok"].id, rows["clip"].id, rows["low"].id, rows["tc"].id]   # the widest first, unread last


def test_the_search_page_documents_both_fields():
    for page in ("SEARCH_SYNTAX.md", "SEARCH_SYNTAX.el.md"):
        text = (Path(__file__).resolve().parents[2] / "docs" / page).read_text(encoding="utf-8")
        for token in ("quality:transcode", "quality:suspect", "quality:unmeasured", "cutoff:", "`cutoff`"):
            assert token in text, f"{page} does not name {token}"


# ── hand-built files, encoded here ───────────────────────────────────────────────────────────────────────────────


def _music(seconds: float, sr: int = 44100) -> np.ndarray:
    """Broadband music-like stereo: a -3 dB/octave bed, high hats every quarter beat, a kick and a saw lead."""
    rng = np.random.default_rng(7)
    n = int(seconds * sr)
    t = np.arange(n) / sr
    f = np.fft.rfftfreq(n, 1 / sr)
    bed = np.fft.irfft(np.fft.rfft(rng.standard_normal((n, 2)), axis=0) / np.sqrt(np.maximum(f, 30))[:, None], n=n, axis=0)
    hats = np.fft.irfft(np.fft.rfft(rng.standard_normal((n, 2)), axis=0) * (f > 6000)[:, None], n=n, axis=0)
    beat = 60 / 145
    hats = hats / np.abs(hats).max() * np.exp(-((t % (beat / 4)) / (beat / 4)) * 18)[:, None]
    kick = np.sin(2 * np.pi * np.cumsum(45 + 80 * np.exp(-(t % beat) * 30)) / sr) * np.exp(-(t % beat) * 7)
    lead = 2 * ((t * 220) % 1) - 1
    mix = 0.35 * bed / np.abs(bed).max() + 0.45 * hats + 0.7 * kick[:, None] + 0.18 * lead[:, None]
    return (mix / np.abs(mix).max() * 0.89).astype(np.float32)


@pytest.fixture
def tools(monkeypatch):
    """The real ffmpeg and ffprobe, with the settings cache cleared before and after (conftest clears CRATEMIND_*)."""
    from app.config import get_settings

    ffmpeg, ffprobe = shutil.which("ffmpeg"), shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        pytest.skip("UNKNOWN: ffmpeg or ffprobe is not installed, so no file could be measured")
    monkeypatch.setenv("CRATEMIND_FFMPEG_PATH", ffmpeg)
    monkeypatch.setenv("CRATEMIND_FFPROBE_PATH", ffprobe)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture(scope="module")
def encoded(tmp_path_factory):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg or not shutil.which("ffprobe"):
        pytest.skip("UNKNOWN: ffmpeg or ffprobe is not installed, so no file could be encoded and measured")
    encoders = subprocess.run([ffmpeg, "-hide_banner", "-encoders"], capture_output=True, text=True).stdout
    if "libmp3lame" not in encoders:
        pytest.skip("UNKNOWN: this ffmpeg has no libmp3lame, so no MP3 could be made")
    folder = tmp_path_factory.mktemp("quality")
    raw = _music(20.0)

    def write(name, signal, *args):
        subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "f32le", "-ar", "44100", "-ac", "2", "-i", "-", *args,
                        str(folder / name)], input=signal.astype("<f4").tobytes(), check=True)

    def convert(src, dst, *args):
        subprocess.run([ffmpeg, "-v", "error", "-y", "-i", str(folder / src), *args, str(folder / dst)], check=True)

    write("master.wav", raw, "-c:a", "pcm_s24le")
    convert("master.wav", "honest_320.mp3", "-c:a", "libmp3lame", "-b:a", "320k")
    convert("master.wav", "honest_128.mp3", "-c:a", "libmp3lame", "-b:a", "128k")
    convert("honest_128.mp3", "fake_320.mp3", "-c:a", "libmp3lame", "-b:a", "320k")
    convert("honest_128.mp3", "fake.wav", "-c:a", "pcm_s16le")
    write("clipped.wav", np.clip(raw * 4, -1, 1), "-c:a", "pcm_s24le")
    write("silence.wav", np.zeros_like(raw), "-c:a", "pcm_s16le")
    # dithered 16-bit silence: noise far under any music (about -100 dBFS)
    write("dither.wav", (np.random.default_rng(3).standard_normal(raw.shape) * 1e-5).astype(np.float32), "-c:a", "pcm_s16le")
    # quiet but real music, 40 dB down: still music
    write("quiet.wav", raw * 0.01, "-c:a", "pcm_s24le")
    # one channel, hard clipped: an upmix to stereo would lower it 3 dB and hide every clip
    write_mono = raw[:, :1]
    subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "f32le", "-ar", "44100", "-ac", "1", "-i", "-", "-c:a", "pcm_s24le",
                    str(folder / "clipped_mono.wav")], input=np.clip(write_mono * 4, -1, 1).astype("<f4").tobytes(), check=True)
    subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "f32le", "-ar", "44100", "-ac", "1", "-i", "-", "-c:a", "pcm_s24le",
                    str(folder / "mono.wav")], input=write_mono.astype("<f4").tobytes(), check=True)
    return folder


@pytest.mark.parametrize(("name", "expected"), [
    ("master.wav", "ok"), ("honest_320.mp3", "ok"), ("honest_128.mp3", "low"), ("fake_320.mp3", "transcode"),
    ("fake.wav", "transcode"), ("clipped.wav", "clipped"), ("silence.wav", "unknown"), ("dither.wav", "unknown"),
    ("quiet.wav", "ok"), ("clipped_mono.wav", "clipped"), ("mono.wav", "ok"),
])
def test_hand_built_files_get_their_verdicts(encoded, tools, name, expected):
    before = (encoded / name).read_bytes()
    result = aq.measure(str(encoded / name))
    assert aq.verdict(result["claim"], result["measurement"]) == expected, result
    assert (encoded / name).read_bytes() == before                  # read only


def test_a_long_file_keeps_fewer_frames_and_reads_the_same_wall(encoded, tools, monkeypatch):
    whole = aq.measure(str(encoded / "honest_128.mp3"))["measurement"]
    monkeypatch.setattr(aq, "MAX_FRAMES", 16)                    # 20 s is about 215 frames: kept down to 16 or fewer
    thinned = aq.measure(str(encoded / "honest_128.mp3"))["measurement"]
    band = 44100 / aq.FRAME * aq.BAND_BINS
    assert abs(thinned["cutoff_hz"] - whole["cutoff_hz"]) <= band + 1
    assert thinned["clips_per_min"] == whole["clips_per_min"]            # the clip counter reads every sample
    assert thinned["seconds"] == whole["seconds"]


@pytest.mark.parametrize("channels", [1, 2, 6])
def test_a_full_scale_sine_frame_reads_about_minus_3_dbfs(channels):
    # The frame power the silence gate compares is a mean square per channel (the module's own factor, which
    # measure_file applies): a full-scale sine is -3 dBFS whatever the channel count.
    n = aq.FRAME
    window = np.hanning(n)
    sine = np.sin(2 * np.pi * 1000.5 * np.arange(n) / 44100)
    spec = np.fft.rfft(np.stack([sine] * channels, axis=1) * window[:, None], axis=0)
    power = (np.abs(spec[:n // 2]) ** 2).sum() * aq.mean_square_factor(channels)
    assert abs(10 * np.log10(power) + 3.0) < 0.2


# ── ffprobe's odd answers, a stuck or failing decoder ────────────────────────────────────────────────────────────


def _probe_answer(monkeypatch, payload: dict):
    import json

    class Done:
        returncode, stdout = 0, json.dumps(payload).encode()

    monkeypatch.setattr(aq.subprocess, "run", lambda *a, **k: Done())
    monkeypatch.setenv("CRATEMIND_FFPROBE_PATH", "/bin/ffprobe-stand-in")
    from app.config import get_settings

    get_settings.cache_clear()


@pytest.fixture
def fresh_settings():
    from app.config import get_settings

    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_a_duration_ffprobe_cannot_give_is_none_not_a_crash(monkeypatch, fresh_settings):
    _probe_answer(monkeypatch, {"streams": [{"codec_name": "mp3", "bit_rate": "320000", "sample_rate": "44100",
                                             "channels": 2, "duration": "N/A"}], "format": {"duration": "N/A"}})
    claim = aq.probe("/x.mp3")
    assert (claim.duration, claim.kbps) == (None, 320)
    _probe_answer(monkeypatch, {"streams": [{"codec_name": "mp3", "sample_rate": "N/A", "duration": "N/A"}],
                                "format": {"duration": "212.4"}})
    assert (aq.probe("/x.mp3").duration, aq.probe("/x.mp3").sample_rate) == (212.4, None)


def test_an_ogg_file_takes_the_containers_bit_rate_only_when_it_holds_nothing_else(monkeypatch, fresh_settings):
    opus = {"codec_name": "opus", "sample_rate": "48000", "channels": 2}
    _probe_answer(monkeypatch, {"streams": [opus], "format": {"bit_rate": "96000", "nb_streams": 1}})
    assert aq.probe("/x.opus").kbps == 96
    _probe_answer(monkeypatch, {"streams": [opus], "format": {"bit_rate": "1400000", "nb_streams": 2}})
    assert aq.probe("/x.opus").kbps is None                       # a cover or a video in the same file: unknown


def _fake_ffmpeg(tmp_path, monkeypatch, script: str):
    """A stand-in decoder: a Python script that writes what the test says, never a real file read."""
    import sys

    tool = tmp_path / "fake-ffmpeg"
    tool.write_text(f"#!{sys.executable}\nimport sys, time\nout = sys.stdout.buffer\n{script}\n", encoding="utf-8")
    tool.chmod(0o755)
    monkeypatch.setenv("CRATEMIND_FFMPEG_PATH", str(tool))
    from app.config import get_settings

    get_settings.cache_clear()


ONE_SECOND = "out.write(bytes(44100 * 8)); out.flush()"


def test_a_stuck_decode_is_a_timeout_never_a_damaged_file(tmp_path, monkeypatch, fresh_settings):
    _fake_ffmpeg(tmp_path, monkeypatch, f"{ONE_SECOND}\ntime.sleep(30)")
    monkeypatch.setattr(aq, "TIMEOUT_S", 0.5)
    with pytest.raises(RuntimeError) as raised:
        aq.measure_file("/x.mp3", 44100)
    assert not isinstance(raised.value, aq.Unreadable)


def test_a_decode_that_ends_with_an_error_is_unreadable(tmp_path, monkeypatch, fresh_settings):
    # ffmpeg ending non-zero after some audio (a drive unplugged mid-read, a broken file): the phase decides which.
    _fake_ffmpeg(tmp_path, monkeypatch, f"{ONE_SECOND}\nsys.stderr.write('Input/output error\\n'); sys.exit(1)")
    with pytest.raises(aq.Unreadable):
        aq.measure_file("/x.mp3", 44100)


def test_the_decoders_error_lines_are_counted_as_they_come(tmp_path, monkeypatch, fresh_settings):
    _fake_ffmpeg(tmp_path, monkeypatch, "for _ in range(12):\n    out.write(bytes(44100 * 8)); sys.stderr.write('bad frame\\n\\n')")
    found = aq.measure_file("/x.mp3", 44100)
    assert (found.errors, found.seconds, found.music) == (12, 12.0, False)


def test_a_mono_decode_counts_one_channel(tmp_path, monkeypatch, fresh_settings):
    hot = "import struct\nout.write(struct.pack('<f', 1.0) * (44100 * 12))"
    _fake_ffmpeg(tmp_path, monkeypatch, hot)
    found = aq.measure_file("/x.wav", 44100, channels=1)
    assert found.seconds == 12.0 and found.clips_per_min == 5.0   # one run in the one channel, over 12 s


def test_clipping_is_counted_per_channel_so_mono_and_stereo_read_alike(tmp_path, monkeypatch, fresh_settings):
    # The same clipped audio, once mono and once in both channels of a stereo file: the same reading.
    _fake_ffmpeg(tmp_path, monkeypatch, "import struct\nout.write(struct.pack('<ff', 1.0, 1.0) * (44100 * 12))")
    stereo = aq.measure_file("/x.wav", 44100, channels=2)
    assert stereo.seconds == 12.0 and stereo.clips_per_min == 5.0     # a run in each channel, per channel


def test_a_read_that_fails_once_is_read_again_and_only_the_second_counts(monkeypatch):
    # One USB hiccup (no audio, or decoder errors) never stores a good file as damaged; a file that fails twice is.
    good = {"claim": _claim(), "measurement": _found(None)}
    hiccup = {"claim": _claim(), "measurement": _found(None, errors=2)}
    for first in (aq.Unreadable("ffmpeg exit 1"), hiccup):
        reads = [first, good]

        def once(path, reads=reads):
            answer = reads.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer

        monkeypatch.setattr(aq, "_measure_once", once)
        assert aq.measure("/x.mp3") is good and reads == []
    monkeypatch.setattr(aq, "_measure_once", lambda path: hiccup)
    twice = aq.measure("/x.mp3")
    assert aq.verdict(twice["claim"], twice["measurement"]) == "damaged"
    calls = []

    def broken(path):
        calls.append(path)
        raise aq.Unreadable("no audio stream")

    monkeypatch.setattr(aq, "_measure_once", broken)
    with pytest.raises(aq.Unreadable):
        aq.measure("/x.mp3")
    assert len(calls) == 2


# ── the phase: away folders, a drive lost mid-decode, a stop, a missing tool ──────────────────────────────────────


def test_a_track_whose_folder_is_away_is_left_and_counted_done(db, measured, monkeypatch):
    from app.services import library_paths
    from app.services.library_paths import PathResolutionError

    def resolve(path, mappings=None):
        if path.startswith("/unplugged/"):
            raise PathResolutionError("/unplugged", "disconnected")
        return path

    monkeypatch.setattr(library_paths, "resolve_source_path", resolve)
    here, away = _tracks(db, "/music/a.mp3", "/unplugged/b.mp3")
    job = Job(kind="analyze")
    db.add(job)
    db.commit()
    result = aa.detect_quality(db, [here.id, away.id], job=job)
    assert measured == ["/music/a.mp3"] and (result["quality"], result["quality_failed"]) == (1, 0)
    assert job.processed == 2
    db.refresh(away)
    assert away.quality_measured_at is None


def test_when_every_track_is_away_the_job_still_counts_them(db, measured, monkeypatch):
    monkeypatch.setattr(aa, "_source_path", lambda track, note=True: None)
    rows = _tracks(db, "/a.mp3", "/b.mp3")
    job = Job(kind="analyze")
    db.add(job)
    db.commit()
    aa.detect_quality(db, [row.id for row in rows], job=job, done=5)
    db.refresh(job)
    assert job.processed == 7 and measured == []


def test_a_drive_lost_during_the_decode_stores_nothing(db, monkeypatch, tmp_path):
    gone = tmp_path / "drive/x.mp3"                               # the decoder reported errors and the file is not there
    monkeypatch.setattr(aa.audio_quality, "measure",
                        lambda path: {"claim": _claim(), "measurement": _found(errors=3)})
    track = _tracks(db, gone)[0]
    result = aa.detect_quality(db, [track.id])
    db.refresh(track)
    assert (result["quality"], result["quality_failed"], track.quality_measured_at) == (0, 1, None)
    there = tmp_path / "there.mp3"
    there.write_bytes(b"x")
    track2 = _tracks(db, there)[0]
    aa.detect_quality(db, [track2.id])
    db.refresh(track2)
    assert track2.quality == "damaged"                              # the file is there: its errors are its own


def test_a_stop_before_the_phase_measures_nothing(db, measured, monkeypatch):
    monkeypatch.setattr(aa, "stop_requested", lambda: True)
    rows = _tracks(db, "/a.mp3")
    assert aa.detect_quality(db, [rows[0].id]) == {"quality": 0, "quality_failed": 0} and measured == []


def test_a_missing_tool_stores_nothing(db, monkeypatch):
    def missing(path):
        raise aq.ToolMissing("ffmpeg unavailable")

    monkeypatch.setattr(aa.audio_quality, "measure", missing)
    track = _tracks(db, "/a.mp3")[0]
    assert aa.detect_quality(db, [track.id]) == {"quality": 0, "quality_failed": 1}
    db.refresh(track)
    assert track.quality_measured_at is None


# ── a confirmed relink never hands the old file's verdict to the new file ────────────────────────────────────────


def test_a_relinked_better_copy_keeps_its_own_quality(db, monkeypatch):
    from app.services import relink, scanner

    now = datetime.now(UTC)
    old = Track(absolute_path="/old/fake.mp3", missing=True, quality="transcode", quality_cutoff_hz=16_538,
                quality_kbps=320, quality_clips=0.0, quality_errors=0, quality_method=aq.METHOD, quality_measured_at=now)
    new = Track(absolute_path="/new/real.flac")
    db.add(old)
    db.add(new)
    db.commit()
    pair = {"old": {"track_id": old.id}, "new": {"track_id": new.id}}
    monkeypatch.setattr(relink, "candidates", lambda session: {"pairs": [pair]})
    assert relink.merge(db, [(old.id, new.id)])["merged"] == 1
    db.expire_all()
    row = db.get(Track, new.id)
    assert all(getattr(row, column) is None for column in scanner.QUALITY_COLUMNS)   # measured afresh next run
    assert aa._quality_targets(db, force=False, track_ids=None, limit=None) == [new.id]
