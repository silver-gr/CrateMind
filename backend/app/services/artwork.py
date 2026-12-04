"""Embedded audio artwork extraction and SoundCloud fallback."""
from __future__ import annotations

import base64
import logging
import os
import subprocess
import threading
from pathlib import Path
from typing import Optional, Tuple

from fastapi import HTTPException
from fastapi.responses import FileResponse, RedirectResponse
from mutagen import File
from mutagen.mp4 import MP4Cover
from sqlmodel import Session, select

from ..config import get_settings
from ..models import SoundCloudTrack, Track, TrackSoundCloudMatch

logger = logging.getLogger(__name__)

# The widths a cover is also kept at (its shorter side, in pixels). A page asks for a cover at the size it draws it
# (`?size=`), and gets the smallest of these that covers it: a browser that shrinks a 1,500 px cover to a 32 px
# table cell samples it so coarsely that it comes out jagged (the owner, 2026-12-05), and decodes megabytes per row.
THUMB_SIZES = (96, 320)
_THUMB_TIMEOUT_S = 15


def _artwork_cache_dir() -> Path:
    settings = get_settings()
    d = settings.db_file.parent / "cache" / "artwork"
    d.mkdir(parents=True, exist_ok=True)
    return d


def forget(track_ids) -> None:
    """Drop CrateMind's own cached covers of tracks whose records are gone (the cache is keyed by track id, and an
    id can be given out again). Only files in the cache folder, named by an integer id; never an audio file."""
    cache_dir = _artwork_cache_dir()
    for track_id in track_ids:
        for suffix in ("jpg", "png", "none"):
            (cache_dir / f"{int(track_id)}.{suffix}").unlink(missing_ok=True)
        for size in THUMB_SIZES:
            for suffix in ("jpg", "png"):
                (cache_dir / f"{int(track_id)}.{size}.{suffix}").unlink(missing_ok=True)


def thumb_size(asked: int | None) -> int | None:
    """The kept width that serves a cover drawn `asked` pixels wide; None for the cover as it is."""
    if asked is None or asked <= 0:
        return None
    return next((size for size in THUMB_SIZES if size >= asked), None)


def _thumbnail(source: Path, size: int) -> Path | None:
    """`source` (a cover in CrateMind's own cache folder) scaled down so its shorter side is `size`, kept beside it
    as `<id>.<size>.<ext>`; a smaller cover is only re-encoded. None when ffmpeg is missing or fails: the caller
    then serves the cover as it is. Writes only inside the cache folder."""
    target = source.with_name(f"{source.stem}.{size}{source.suffix}")
    if target.is_file():
        return target
    ffmpeg = get_settings().ffmpeg
    if not ffmpeg:
        return None
    # A name of its own per writer, moved into place whole: two requests for one cover never share a half-written file.
    part = source.with_name(f"{source.stem}.{size}.part-{os.getpid()}-{threading.get_ident()}{source.suffix}")
    scale = f"scale=w='if(gt(iw,ih),-2,min({size},iw))':h='if(gt(iw,ih),min({size},ih),-2)':flags=lanczos"
    try:
        subprocess.run(
            [ffmpeg, "-v", "error", "-nostdin", "-y", "-i", str(source), "-frames:v", "1", "-vf", scale,
             "-q:v", "2", "-update", "1", str(part)],
            check=True, capture_output=True, stdin=subprocess.DEVNULL, timeout=_THUMB_TIMEOUT_S,
        )
        if part.stat().st_size == 0:
            raise OSError("empty thumbnail")
        os.replace(part, target)
        return target
    except (OSError, subprocess.SubprocessError) as exc:
        logger.debug("artwork thumbnail failed for %s: %s", source.name, exc)
        part.unlink(missing_ok=True)
        return None


def extract_embedded_artwork(audio_path: str) -> Optional[Tuple[bytes, str]]:
    """Extract embedded artwork bytes and MIME type from an audio file using mutagen.

    Supports:
    - ID3 (MP3, AIFF, WAV with ID3): APIC frames
    - MP4 / M4A: covr atoms
    - FLAC / OGG: Picture objects and METADATA_BLOCK_PICTURE
    """
    from .library_paths import resolve_media_path

    try:
        path = resolve_media_path(audio_path)
    except OSError:
        return None
    if not path.is_file():
        return None

    try:
        f = File(str(path))
        if not f:
            return None

        # 1. ID3 tags (MP3, AIFF, WAV with ID3)
        if f.tags:
            for k, v in f.tags.items():
                if k.startswith("APIC"):
                    mime = getattr(v, "mime", "image/jpeg") or "image/jpeg"
                    return v.data, mime
                elif k == "covr" and v:
                    cov = v[0]
                    fmt = getattr(cov, "imageformat", None)
                    mime = "image/png" if fmt == MP4Cover.FORMAT_PNG else "image/jpeg"
                    return bytes(cov), mime
                elif k.lower() == "metadata_block_picture" and v:
                    try:
                        raw = base64.b64decode(v[0])
                        from mutagen.flac import Picture
                        pic = Picture(raw)
                        return pic.data, pic.mime or "image/jpeg"
                    except Exception:
                        pass

        # 2. FLAC pictures attribute
        if hasattr(f, "pictures") and f.pictures:
            pic = f.pictures[0]
            mime = getattr(pic, "mime", "image/jpeg") or "image/jpeg"
            return pic.data, mime

    except Exception as exc:
        logger.debug("mutagen artwork extraction failed for %s: %s", audio_path, exc)

    return None


def _cover_response(path: Path, size: int | None) -> FileResponse:
    shown = (_thumbnail(path, size) if size else None) or path
    return FileResponse(
        shown,
        media_type="image/png" if path.suffix == ".png" else "image/jpeg",
        headers={"Cache-Control": "public, max-age=604800, immutable"},
    )


def get_track_artwork_response(session: Session, track_id: int, size: int | None = None):
    """Serve track artwork from cache/file, fallback to SoundCloud, or 404. `size` (see `thumb_size`) asks for the
    cover scaled down to one of `THUMB_SIZES`."""
    size = thumb_size(size)
    track = session.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "track not found")

    cache_dir = _artwork_cache_dir()
    cache_jpg = cache_dir / f"{track_id}.jpg"
    cache_png = cache_dir / f"{track_id}.png"
    cache_none = cache_dir / f"{track_id}.none"

    # Fast path 1: cached embedded artwork
    if cache_jpg.is_file():
        return _cover_response(cache_jpg, size)
    if cache_png.is_file():
        return _cover_response(cache_png, size)

    # Extraction path: if we haven't already marked it as having no embedded art
    if not cache_none.is_file() and track.absolute_path:
        art = extract_embedded_artwork(track.absolute_path)
        if art:
            data, mime = art
            is_png = "png" in mime.lower()
            out_file = cache_png if is_png else cache_jpg
            try:
                out_file.write_bytes(data)
                return _cover_response(out_file, size)
            except Exception as exc:
                logger.warning("failed writing artwork cache for track %s: %s", track_id, exc)
                from fastapi import Response
                return Response(
                    content=data,
                    media_type=mime,
                    headers={"Cache-Control": "public, max-age=604800, immutable"},
                )
        else:
            try:
                from .library_paths import resolve_source_path
                if resolve_source_path(track.absolute_path).is_file():
                    cache_none.touch()
            except OSError:
                pass

    from ..runtime_profile import RuntimeProfile, get_runtime_profile
    if get_runtime_profile() is RuntimeProfile.DESKTOP_CORE:
        raise HTTPException(404, "Δεν υπάρχει τοπικό εξώφυλλο.")

    # Fast path 2: fallback to SoundCloud artwork (web profile only)
    sc_art = session.exec(
        select(SoundCloudTrack.artwork_url)
        .join(
            TrackSoundCloudMatch,
            TrackSoundCloudMatch.soundcloud_track_id == SoundCloudTrack.soundcloud_track_id,
        )
        .where(TrackSoundCloudMatch.track_id == track_id)
    ).first()

    if sc_art:
        return RedirectResponse(
            url=sc_art,
            status_code=307,
            headers={"Cache-Control": "public, max-age=86400"},
        )

    raise HTTPException(404, "artwork not found")
