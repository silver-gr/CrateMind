"""An AIFF file served as the WAV it would be, without writing anything.

AIFF holds plain PCM, as WAV does, in another wrapper and (mostly) the other byte
order. WebKit decodes AIFF, Chromium (WebView2 on Windows) does not, and every
engine decodes WAV. So the audio route answers an AIFF track as a WAV of the same
samples: a 44-byte header made here, then the file's own sample bytes, each sample's
bytes turned round while they are read. Nothing is transcoded, cached or written,
the virtual file's size is known up front, and any byte range of it can be read,
so seeking works as for a real WAV.

Read-only: the source file is only opened for reading.
"""
from __future__ import annotations

import struct
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from .library_paths import resolve_media_path

EXTENSIONS = {"aif", "aiff"}
CONTENT_TYPE = "audio/wav"
CHUNK = 64 * 1024

# AIFF-C sample layouts that are plain PCM: (floating point, big-endian).
_PCM_KINDS: dict[bytes, tuple[bool, bool]] = {
    b"NONE": (False, True), b"twos": (False, True), b"in24": (False, True), b"in32": (False, True),
    b"sowt": (False, False),
    b"fl32": (True, True), b"FL32": (True, True), b"fl64": (True, True), b"FL64": (True, True),
}
_FLIP_8 = bytes(value ^ 0x80 for value in range(256))  # AIFF 8-bit is signed, WAV 8-bit is not
_MAX_CHUNKS = 4096


@dataclass(frozen=True)
class WavView:
    header: bytes
    data_offset: int  # where the sample bytes start in the AIFF file
    data_size: int
    width: int  # bytes per sample
    swap: bool

    @property
    def size(self) -> int:
        return len(self.header) + self.data_size


def is_aiff(extension: str | None) -> bool:
    return bool(extension) and extension.lower().lstrip(".") in EXTENSIONS


def _extended(raw: bytes) -> float:
    """The 80-bit IEEE extended number AIFF keeps its sample rate in."""
    exponent = ((raw[0] & 0x7F) << 8) | raw[1]
    mantissa = int.from_bytes(raw[2:10], "big")
    if exponent == 0x7FFF:
        return 0.0
    return mantissa * 2.0 ** (exponent - 16383 - 63)


def open_view(path: Path | str) -> WavView | None:
    """The WAV view of an AIFF file, or None when it is not PCM this module can re-wrap
    (not an AIFF, a compressed AIFF-C, a damaged file)."""
    path = resolve_media_path(path)
    try:
        file_size = path.stat().st_size
        with open(path, "rb") as f:
            head = f.read(12)
            if len(head) < 12 or head[:4] != b"FORM" or head[8:] not in (b"AIFF", b"AIFC"):
                return None
            common: bytes | None = None
            sound: tuple[int, int] | None = None  # (offset of the samples, bytes of them in the chunk)
            position = 12
            for _ in range(_MAX_CHUNKS):
                if (common is not None and sound is not None) or position + 8 > file_size:
                    break
                f.seek(position)
                chunk_id, chunk_size = struct.unpack(">4sL", f.read(8))
                if chunk_id == b"COMM":
                    common = f.read(min(chunk_size, 64))
                elif chunk_id == b"SSND" and chunk_size >= 8:
                    skip = struct.unpack(">L", f.read(4))[0]
                    sound = (position + 16 + skip, chunk_size - 8 - skip)
                position += 8 + chunk_size + (chunk_size & 1)
    except (OSError, struct.error):
        return None
    if common is None or sound is None or len(common) < 18:
        return None
    channels, frames, bits = struct.unpack(">hLh", common[:8])
    rate = round(_extended(common[8:18]))
    floating, big_endian = _PCM_KINDS.get(common[18:22] if len(common) >= 22 else b"NONE", (None, None))
    if floating is None:
        return None
    width = (bits + 7) // 8
    if channels < 1 or rate < 1 or width not in ((4, 8) if floating else (1, 2, 3, 4)):
        return None
    block = channels * width
    data_offset, in_chunk = sound
    data_size = min(frames * block, in_chunk, file_size - data_offset)
    data_size -= data_size % block
    if data_size < 0:
        return None
    header = (b"RIFF" + struct.pack("<L", 36 + data_size) + b"WAVEfmt "
              + struct.pack("<LHHLLHH", 16, 3 if floating else 1, channels, rate, rate * block, block, width * 8)
              + b"data" + struct.pack("<L", data_size))
    return WavView(header, data_offset, data_size, width, bool(big_endian) and width > 1)


def _as_wav(raw: bytes, view: WavView) -> bytes:
    if view.width == 1:
        return raw.translate(_FLIP_8)
    if not view.swap:
        return raw
    width = view.width
    out = bytearray(len(raw))
    for index in range(width):
        out[index::width] = raw[width - 1 - index::width]
    return bytes(out)


def iter_range(path: Path | str, view: WavView, start: int, end: int, chunk: int = CHUNK) -> Iterator[bytes]:
    """Yield bytes[start:end+1] of the virtual WAV. Streams from disk."""
    head = len(view.header)
    if start < head:
        yield view.header[start:min(end + 1, head)]
    first = max(start, head) - head  # in sample-data coordinates
    stop = min(end + 1 - head, view.data_size)
    if stop <= first:
        return
    width = view.width
    step = max(chunk - chunk % width, width)
    position = first - first % width  # whole samples only: a sample is turned round as one piece
    with open(resolve_media_path(path), "rb") as f:
        f.seek(view.data_offset + position)
        while position < stop:
            wanted = min(step, stop + (-stop % width) - position)
            raw = f.read(wanted)
            raw = raw[:len(raw) - len(raw) % width]
            if not raw:
                break
            block = _as_wav(raw, view)
            yield block[max(first - position, 0):min(stop - position, len(block))]
            position += len(raw)
