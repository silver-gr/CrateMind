"""AIFF plays: the audio route serves an AIFF as the WAV of its own samples (services/aiff_wav.py).

Fixtures are built by hand in tmp_path. The checks against ffmpeg report UNKNOWN without it.
"""
from __future__ import annotations

import io
import shutil
import struct
import subprocess
import wave
from pathlib import Path

import pytest
from sqlmodel import Session, select

from app.services import aiff_wav, streaming

_RATE_44100 = b"\x40\x0e\xac\x44" + b"\x00" * 6  # 44,100 as an 80-bit extended number


def _chunk(name: bytes, body: bytes) -> bytes:
    return name + struct.pack(">L", len(body)) + body + (b"\x00" if len(body) % 2 else b"")


def make_aiff(path: Path, samples: bytes, *, channels: int = 1, bits: int = 16, kind: bytes | None = None,
              before: bytes = b"", skip: int = 0) -> Path:
    """A hand-built AIFF (or AIFF-C when `kind` names a sample layout). `samples` are the sample bytes as the
    file holds them; `before` goes between COMM and SSND; `skip` is SSND's own offset field."""
    frames = len(samples) // (channels * ((bits + 7) // 8))
    common = struct.pack(">hLh", channels, frames, bits) + _RATE_44100
    if kind is not None:
        common += kind + b"\x00\x00"  # an empty pascal string, padded
    body = ((b"AIFC" if kind is not None else b"AIFF") + _chunk(b"COMM", common) + before
            + _chunk(b"SSND", struct.pack(">LL", skip, 0) + b"\x55" * skip + samples))
    path.write_bytes(b"FORM" + struct.pack(">L", len(body)) + body)
    return path


def _virtual(path: Path) -> bytes:
    view = aiff_wav.open_view(path)
    assert view is not None
    whole = b"".join(aiff_wav.iter_range(path, view, 0, view.size - 1))
    assert len(whole) == view.size
    return whole


def _frames(wav_bytes: bytes) -> tuple[tuple[int, int, int], bytes]:
    with wave.open(io.BytesIO(wav_bytes)) as w:
        return (w.getnchannels(), w.getsampwidth(), w.getframerate()), w.readframes(w.getnframes())


def _swapped(samples: bytes, width: int) -> bytes:
    return b"".join(samples[i:i + width][::-1] for i in range(0, len(samples), width))


def test_extension_check():
    assert aiff_wav.is_aiff("aiff") and aiff_wav.is_aiff(".AIF")
    assert not aiff_wav.is_aiff("wav") and not aiff_wav.is_aiff(None) and not aiff_wav.is_aiff("")
    # The plain streaming table still has no AIFF type: the route sends it through aiff_wav.
    assert streaming.content_type_for("aiff") is None and streaming.content_type_for("aif") is None


@pytest.mark.parametrize("bits,channels", [(16, 1), (16, 2), (24, 2), (32, 1)])
def test_big_endian_pcm_becomes_the_same_samples_in_a_wav(tmp_path, bits, channels):
    width = bits // 8
    samples = bytes((i * 37 + 11) % 256 for i in range(width * channels * 50))
    path = make_aiff(tmp_path / "t.aiff", samples, channels=channels, bits=bits)
    params, frames = _frames(_virtual(path))
    assert params == (channels, width, 44100)
    assert frames == _swapped(samples, width)


def test_eight_bit_is_made_unsigned(tmp_path):
    samples = bytes(range(256))
    _, frames = _frames(_virtual(make_aiff(tmp_path / "t.aif", samples, bits=8)))
    assert frames == bytes(v ^ 0x80 for v in samples)


def test_a_bit_depth_between_bytes_keeps_its_container(tmp_path):
    samples = bytes(range(60))
    params, frames = _frames(_virtual(make_aiff(tmp_path / "t.aiff", samples, bits=20)))
    assert params == (1, 3, 44100) and frames == _swapped(samples, 3)


def test_little_endian_aiff_c_is_not_swapped(tmp_path):
    samples = bytes(range(64))
    _, frames = _frames(_virtual(make_aiff(tmp_path / "t.aiff", samples, channels=2, kind=b"sowt")))
    assert frames == samples


def test_float_aiff_c_is_a_float_wav(tmp_path):
    values = [0.0, 0.5, -0.25, 1.0]
    path = make_aiff(tmp_path / "t.aiff", struct.pack(">4f", *values), bits=32, kind=b"fl32")
    whole = _virtual(path)
    assert struct.unpack("<H", whole[20:22])[0] == 3  # WAVE_FORMAT_IEEE_FLOAT
    assert list(struct.unpack("<4f", whole[44:])) == values


def test_chunks_around_the_sound_and_its_own_offset(tmp_path):
    samples = bytes(range(40))
    path = make_aiff(tmp_path / "t.aiff", samples, before=_chunk(b"NAME", b"odd") + _chunk(b"ID3 ", b"x" * 31),
                     skip=6)
    with open(path, "ab") as f:
        f.write(_chunk(b"ANNO", b"after the sound"))
    _, frames = _frames(_virtual(path))
    assert frames == _swapped(samples, 2)


def test_sound_before_the_common_chunk(tmp_path):
    samples = bytes(range(16))
    common = struct.pack(">hLh", 1, 8, 16) + _RATE_44100
    body = b"AIFF" + _chunk(b"SSND", struct.pack(">LL", 0, 0) + samples) + _chunk(b"COMM", common)
    path = tmp_path / "t.aiff"
    path.write_bytes(b"FORM" + struct.pack(">L", len(body)) + body)
    assert _frames(_virtual(path))[1] == _swapped(samples, 2)


def test_a_cut_off_file_serves_the_whole_frames_it_has(tmp_path):
    path = make_aiff(tmp_path / "t.aiff", bytes(range(200)), channels=2, bits=24)
    path.write_bytes(path.read_bytes()[:-7])  # 193 sample bytes left: 32 whole frames of 6
    view = aiff_wav.open_view(path)
    assert view.data_size == 192
    assert _frames(_virtual(path))[1] == _swapped(bytes(range(192)), 3)


@pytest.mark.parametrize("bits", [8, 16, 24, 32])
def test_every_byte_range_equals_a_slice_of_the_whole(tmp_path, bits):
    width = bits // 8
    path = make_aiff(tmp_path / "t.aiff", bytes((i * 7) % 256 for i in range(width * 2 * 9)), channels=2, bits=bits)
    view = aiff_wav.open_view(path)
    whole = _virtual(path)
    for start in range(view.size):
        for end in range(start, view.size):
            # a 5-byte read step: chunk edges fall inside samples, as a 64 KiB step does on 24-bit audio
            got = b"".join(aiff_wav.iter_range(path, view, start, end, chunk=5))
            assert got == whole[start:end + 1], (start, end)


def test_what_is_not_plain_pcm_has_no_view(tmp_path):
    assert aiff_wav.open_view(make_aiff(tmp_path / "ulaw.aiff", b"\x00" * 16, kind=b"ulaw")) is None
    junk = tmp_path / "junk.aiff"
    junk.write_bytes(b"FORM....AIFF")
    assert aiff_wav.open_view(junk) is None
    no_sound = tmp_path / "nosound.aiff"
    body = b"AIFF" + _chunk(b"COMM", struct.pack(">hLh", 1, 0, 16) + _RATE_44100)
    no_sound.write_bytes(b"FORM" + struct.pack(">L", len(body)) + body)
    assert aiff_wav.open_view(no_sound) is None
    wav = tmp_path / "really.aiff"
    with wave.open(str(wav), "w") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(8000), w.writeframes(b"\x00" * 8)
    assert aiff_wav.open_view(wav) is None
    assert aiff_wav.open_view(tmp_path / "missing.aiff") is None


# --- the route ---

def _add_track(path: Path) -> int:
    import app.db as dbmod
    from app.models import Track

    with Session(dbmod.get_engine()) as s:
        t = Track(absolute_path=str(path), extension=path.suffix.lstrip(".").lower(), file_name=path.name,
                  missing=False)
        s.add(t)
        s.commit()
        s.refresh(t)
        return t.id


def test_route_serves_an_aiff_as_wav_and_leaves_the_file_alone(client, tmp_path):
    samples = bytes((i * 13) % 256 for i in range(4 * 3000))
    path = make_aiff(tmp_path / "Track.AIFF", samples, channels=2)
    before = (path.read_bytes(), path.stat().st_mtime_ns, path.stat().st_ino)
    tid = _add_track(path)

    r = client.get(f"/api/tracks/{tid}/audio")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("audio/wav")
    assert r.headers["accept-ranges"] == "bytes"
    assert int(r.headers["content-length"]) == len(r.content) == 44 + len(samples)
    params, frames = _frames(r.content)
    assert params == (2, 2, 44100) and frames == _swapped(samples, 2)

    part = client.get(f"/api/tracks/{tid}/audio", headers={"Range": "bytes=41-1001"})
    assert part.status_code == 206
    assert part.headers["content-range"] == f"bytes 41-1001/{len(r.content)}"
    assert part.content == r.content[41:1002]
    tail = client.get(f"/api/tracks/{tid}/audio", headers={"Range": "bytes=-333"})
    assert tail.status_code == 206 and tail.content == r.content[-333:]
    past = client.get(f"/api/tracks/{tid}/audio", headers={"Range": f"bytes={len(r.content)}-"})
    assert past.status_code == 416 and past.headers["content-range"] == f"bytes */{len(r.content)}"

    assert (path.read_bytes(), path.stat().st_mtime_ns, path.stat().st_ino) == before
    assert sorted(p.name for p in tmp_path.iterdir() if p.suffix.lower() in (".aiff", ".wav")) == ["Track.AIFF"]


def test_route_refuses_in_greek_what_it_cannot_rewrap(client, tmp_path):
    for path in (make_aiff(tmp_path / "ulaw.aif", b"\x00" * 16, kind=b"ulaw"), tmp_path / "junk.aiff"):
        if not path.exists():
            path.write_bytes(b"FORM....AIFF")
        r = client.get(f"/api/tracks/{_add_track(path)}/audio")
        assert r.status_code == 415
        detail = r.json()["detail"]
        assert "AIFF" in detail and any("Ͱ" <= ch <= "Ͽ" for ch in detail)


def test_missing_aiff_is_gone_like_any_other(client, tmp_path):
    assert client.get(f"/api/tracks/{_add_track(tmp_path / 'gone.aiff')}/audio").status_code == 410


# --- the rest of the path: scan, tags, decode ---

def test_scan_lists_an_aiff_with_its_tags_and_length(db, tmp_path):
    from mutagen.aiff import AIFF
    from mutagen.id3 import TIT2, TPE1

    from app.models import Track
    from app.services import scanner

    lib = tmp_path / "lib"
    lib.mkdir()
    path = make_aiff(lib / "one.aiff", b"\x00" * (2 * 2 * 44100), channels=2)  # one second
    audio = AIFF(path)
    audio.add_tags()
    audio.tags.add(TIT2(encoding=3, text="Τίτλος"))
    audio.tags.add(TPE1(encoding=3, text="Καλλιτέχνης"))
    audio.save()
    make_aiff(lib / "two.aif", b"\x00" * 64)

    ffprobe = shutil.which("ffprobe")
    assert scanner.scan(db, [lib], ffprobe=ffprobe)["added"] == 2
    rows = {t.file_name: t for t in db.exec(select(Track)).all()}
    assert set(rows) == {"one.aiff", "two.aif"}
    one = rows["one.aiff"]
    assert (one.title, one.artist, one.extension) == ("Τίτλος", "Καλλιτέχνης", "aiff")
    # The tagged file (an ID3 chunk after the sound) still serves its samples.
    assert _frames(_virtual(path))[1] == b"\x00" * (2 * 2 * 44100)
    if not ffprobe:
        pytest.skip("UNKNOWN: no ffprobe on PATH, so the length of a scanned AIFF was not checked")
    assert one.duration == pytest.approx(1.0, abs=0.01)


def _pcm(ffmpeg: str, source: Path) -> bytes:
    done = subprocess.run([ffmpeg, "-nostdin", "-v", "error", "-i", str(source), "-f", "s32le", "-"],
                          stdin=subprocess.DEVNULL, capture_output=True, check=True, timeout=60)
    return done.stdout


@pytest.mark.parametrize("codec", ["pcm_s16be", "pcm_s24be", "pcm_s32be", "pcm_s8", "pcm_s16le", "pcm_f32be"])
def test_ffmpeg_hears_the_same_samples_in_the_wav_view(tmp_path, codec):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        pytest.skip("UNKNOWN: no ffmpeg on PATH, so the WAV view was not compared with a real decoder")
    source = tmp_path / "made.aiff"
    subprocess.run([ffmpeg, "-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=330:duration=0.5",
                    "-ac", "2", "-ar", "48000", "-c:a", codec, str(source)],
                   stdin=subprocess.DEVNULL, check=True, timeout=60)
    served = tmp_path / "served.wav"
    served.write_bytes(_virtual(source))
    ours, theirs = _pcm(ffmpeg, served), _pcm(ffmpeg, source)
    assert len(theirs) == 2 * 4 * 24000 and ours == theirs


def test_the_analysis_decode_reads_an_aiff(tmp_path, monkeypatch):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        pytest.skip("UNKNOWN: no ffmpeg on PATH, so the analysis decode of an AIFF was not measured")
    from app.config import get_settings
    from app.services import audio_analysis

    monkeypatch.setenv("CRATEMIND_FFMPEG_PATH", ffmpeg)
    get_settings.cache_clear()
    if not get_settings().ffmpeg:
        pytest.skip("UNKNOWN: the settings found no ffmpeg, so the analysis decode of an AIFF was not measured")
    source = tmp_path / "made.aiff"
    subprocess.run([ffmpeg, "-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=330:duration=1",
                    "-c:a", "pcm_s16be", str(source)], stdin=subprocess.DEVNULL, check=True, timeout=60)
    try:
        mono = audio_analysis.decode_audio(str(source))
    finally:
        get_settings.cache_clear()
    assert len(mono) == pytest.approx(audio_analysis.SAMPLE_RATE, rel=0.01)
    assert float(abs(mono).max()) > 0.05
