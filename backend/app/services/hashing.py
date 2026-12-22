"""Content hashing for track identity (see models.Track identity strategy)."""
from __future__ import annotations

import hashlib
from datetime import datetime
from pathlib import Path

from .library_paths import resolve_media_path

_HEAD_TAIL = 256 * 1024  # 256 KiB from each end


def quick_hash(path: Path) -> str | None:
    """Fast content fingerprint: size + first/last N bytes. Stable for a file
    whose bytes don't change. Returns None if unreadable."""
    try:
        path = resolve_media_path(path)
        size = path.stat().st_size
        h = hashlib.sha256()
        h.update(str(size).encode())
        with path.open("rb") as f:
            head = f.read(_HEAD_TAIL)
            h.update(head)
            if size > _HEAD_TAIL:
                f.seek(max(0, size - _HEAD_TAIL))
                h.update(f.read(_HEAD_TAIL))
        return h.hexdigest()
    except OSError:
        return None


def full_hash(path: Path) -> str | None:
    """Full SHA256 of the file. Slower; optional."""
    try:
        path = resolve_media_path(path)
        h = hashlib.sha256()
        with path.open("rb") as f:
            for chunk in iter(lambda: f.read(1024 * 1024), b""):
                h.update(chunk)
        return h.hexdigest()
    except OSError:
        return None


def mp3_audio_hash(path: Path) -> str | None:
    """A hash of an MP3 without its tags (leading ID3v2 blocks and their padding, trailing ID3v1 and APEv2), so a retag
    keeps it. None is «unknown»: another format (in the other containers the header can change how the same bytes
    play), no Layer III frame where the audio should start, or a tag whose size does not fit the file."""
    try:
        path = resolve_media_path(path)
        if path.suffix.lower() != ".mp3":
            return None
        with path.open("rb") as f:
            start, end = 0, f.seek(0, 2)
            while True:
                f.seek(start)
                head = f.read(10)
                if head[:3] != b"ID3":
                    break
                if len(head) < 10 or max(head[6:10]) > 127:
                    return None
                size = head[6] << 21 | head[7] << 14 | head[8] << 7 | head[9]
                start += 10 + size + (10 if head[5] & 0x10 else 0)
                if start >= end:
                    return None
            while end - start >= 128:                       # the two trailing tags come in either order
                f.seek(end - 128)
                tail = f.read(128)
                if tail[:3] == b"TAG":
                    end -= 128
                elif tail[96:104] == b"APETAGEX":
                    size = int.from_bytes(tail[108:112], "little") + (32 if tail[119] & 0x80 else 0)
                    if not 32 <= size < end - start:
                        return None
                    end -= size
                else:
                    break
            f.seek(start)
            while start < end and (block := f.read(min(4096, end - start))):      # padding a tagger left outside the tag
                start += len(block) - len(block.lstrip(b"\0"))
                if block.strip(b"\0"):
                    break
            f.seek(start)
            frame = f.read(4)
            layer3 = (len(frame) == 4 and frame[0] == 0xFF and frame[1] & 0xE6 == 0xE2 and frame[1] & 0x18 != 0x08
                      and frame[2] >> 4 != 0xF and frame[2] & 0x0C != 0x0C)
            if not layer3 or end - start < 4:
                return None
            f.seek(start)
            digest, left = hashlib.blake2b(digest_size=20), end - start
            while left > 0 and (block := f.read(min(1 << 20, left))):
                digest.update(block)
                left -= len(block)
        return None if left else digest.hexdigest()
    except OSError:
        return None


def _stamp(measured_at: datetime) -> str:
    return measured_at.strftime("%Y%m%d%H%M%S%f")      # the same for the aware time written and the naive one read back


def bound_audio(measured_at: datetime, audio: str) -> str:
    """`tracks.quality_audio`: the audio's hash with the time of the measurement it belongs to."""
    return f"{_stamp(measured_at)} {audio}"


def audio_of(measured_at: datetime | None, bound: str | None) -> str | None:
    """The hash in `bound`, only when it belongs to the measurement made at `measured_at`: an older app that measured
    since, or a merge of two rows, leaves a time that does not match."""
    stamp, _, audio = (bound or "").partition(" ")
    return audio if audio and measured_at is not None and stamp == _stamp(measured_at) else None
