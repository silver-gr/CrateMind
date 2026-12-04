"""Tests for track artwork endpoint with embedded artwork and SoundCloud fallback."""
from __future__ import annotations

from pathlib import Path
from sqlmodel import Session

from app.models import SoundCloudTrack, Track, TrackSoundCloudMatch
import app.db as dbmod


def test_artwork_not_found(client):
    res = client.get("/api/tracks/999999/artwork")
    assert res.status_code == 404


def test_artwork_soundcloud_fallback(client):
    with Session(dbmod.get_engine()) as s:
        t = Track(
            absolute_path="/nonexistent/track.mp3",
            extension="mp3",
            file_name="track.mp3",
            missing=False,
        )
        s.add(t)
        s.commit()
        s.refresh(t)

        sc = SoundCloudTrack(
            soundcloud_track_id=123456789,
            urn="soundcloud:tracks:123456789",
            title="SC Test",
            artwork_url="https://i1.sndcdn.com/artworks-test-large.jpg",
            raw_json="{}",
            fetched_at="2026-09-19T18:00:00Z",
        )
        s.add(sc)
        s.commit()

        match = TrackSoundCloudMatch(
            track_id=t.id,
            soundcloud_track_id=sc.soundcloud_track_id,
            confidence=0.95,
            method="auto_high_confidence",
            reasons_json="[]",
            matched_at="2026-09-19T18:00:00Z",
        )
        s.add(match)
        s.commit()
        track_id = t.id

    res = client.get(f"/api/tracks/{track_id}/artwork", follow_redirects=False)
    assert res.status_code == 307
    assert res.headers["location"] == "https://i1.sndcdn.com/artworks-test-large.jpg"


def _png(width: int, height: int) -> bytes:
    """A plain RGB PNG built by hand (a horizontal ramp, so it is not one flat colour)."""
    import struct
    import zlib

    def chunk(kind: bytes, body: bytes) -> bytes:
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))

    row = b"\x00" + b"".join(bytes((x * 255 // width, 80, 200)) for x in range(width))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(row * height)) + chunk(b"IEND", b""))


def _png_size(data: bytes) -> tuple[int, int]:
    import struct
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    return struct.unpack(">II", data[16:24])


def _cached_cover(width: int, height: int) -> tuple[int, bytes]:
    """A track whose cover already sits in CrateMind's own cache folder, as after a first request."""
    from app.services import artwork
    with Session(dbmod.get_engine()) as s:
        name = f"cover-{width}x{height}.mp3"
        t = Track(absolute_path=f"/nonexistent/{name}", extension="mp3", file_name=name, missing=False)
        s.add(t)
        s.commit()
        s.refresh(t)
        track_id = t.id
    data = _png(width, height)
    (artwork._artwork_cache_dir() / f"{track_id}.png").write_bytes(data)
    return track_id, data


def test_the_kept_width_is_the_smallest_that_covers_the_asked_one():
    from app.services.artwork import THUMB_SIZES, thumb_size
    assert THUMB_SIZES == (96, 320)
    assert [thumb_size(n) for n in (None, 0, -5, 64, 96, 97, 300, 320, 321, 4000)] == [None, None, None, 96, 96, 320, 320, 320, None, None]


def test_a_cover_comes_scaled_down_to_the_asked_size_and_whole_without_one(client):
    import shutil

    import pytest
    from app.services import artwork

    track_id, data = _cached_cover(900, 600)
    # Without a size (or above the largest kept width): the cover as it is, byte for byte.
    assert client.get(f"/api/tracks/{track_id}/artwork").content == data
    assert client.get(f"/api/tracks/{track_id}/artwork?size=2000").content == data
    if not shutil.which("ffmpeg"):
        pytest.skip("UNKNOWN: no ffmpeg on PATH, so the scaling itself was not measured")
    small = client.get(f"/api/tracks/{track_id}/artwork?size=64")
    assert small.status_code == 200 and small.headers["content-type"] == "image/png"
    assert _png_size(small.content) == (144, 96)          # the shorter side is the kept width; the shape is kept
    assert _png_size(client.get(f"/api/tracks/{track_id}/artwork?size=300").content) == (480, 320)
    cache = artwork._artwork_cache_dir()
    assert sorted(p.name for p in cache.glob(f"{track_id}.*")) == [f"{track_id}.320.png", f"{track_id}.96.png", f"{track_id}.png"]
    # A cover smaller than the kept width is never blown up.
    tiny_id, _ = _cached_cover(60, 60)
    assert _png_size(client.get(f"/api/tracks/{tiny_id}/artwork?size=96").content) == (60, 60)
    # Removing the track's record drops its scaled copies with the cover.
    artwork.forget([track_id])
    assert list(cache.glob(f"{track_id}.*")) == []


def test_without_ffmpeg_the_cover_is_served_as_it_is(client, monkeypatch):
    from app.config import Settings

    track_id, data = _cached_cover(400, 400)
    monkeypatch.setattr(Settings, "ffmpeg", property(lambda self: None))
    res = client.get(f"/api/tracks/{track_id}/artwork?size=96")
    assert res.status_code == 200 and res.content == data
