"""Local artwork copied for the YouTube package. Only published items have metadata."""
from __future__ import annotations

import asyncio
import hashlib
import json
import math
import os
import re
import stat
import subprocess
import threading
import unicodedata
import uuid
from collections.abc import AsyncIterable, Callable, Iterator
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from datetime import UTC, datetime
from fractions import Fraction
from functools import lru_cache
from pathlib import Path
from typing import BinaryIO, Literal

from pydantic import BaseModel, Field, ValidationError

from . import llm_config, recorder
from .recorder import RecordingError

MAX_IMAGE_BYTES = 25 * 1024**2
MAX_UPLOAD_BYTES = 300 * 1024**2
STORE_LIMIT = 2 * 1024**3
MAX_JSON_BYTES = 4096
MAX_POSTER_BYTES = 16 * 1024**2
MAX_THUMB_BYTES = 2 * 1024**2
MAX_LOOP_SECONDS = 60
MAX_LOOP_FRAMES = 7200
PROBE_TIMEOUT = 15
DECODE_TIMEOUT = 75

NO_FFMPEG = "Για την προσθήκη γραφικών χρειάζονται το ffmpeg και το ffprobe."
INVALID_ART = "Το αρχείο δεν είναι αναγνώσιμη εικόνα PNG ή JPEG, GIF ή βίντεο MP4, MOV ή WebM."
INVALID_LOOP = "Η κίνηση χρειάζεται τουλάχιστον δύο καρέ, διάρκεια από 0,2 έως 60 δευτ. και έως 7.200 καρέ."
INVALID_SIZE = "Η εικόνα χωρά έως 8.192 px ανά πλευρά και η κίνηση έως 3.840 × 2.160 px."
TOO_LARGE = "Η εικόνα χωρά έως 25 MB και το αρχείο κίνησης έως 300 MB."
NO_ROOM = "Τα γραφικά χωρούν έως 2 GB και πρέπει να μείνουν τουλάχιστον 2 GB ελεύθερα στον δίσκο."
FOLDER_ERROR = "Ο φάκελος γραφικών δεν είναι διαθέσιμος ή δείχνει σε άλλη θέση."
WRITE_ERROR = "Το αρχείο γραφικών δεν μπόρεσε να αποθηκευτεί ή να αφαιρεθεί."
NOT_FOUND = "Το αρχείο γραφικών δεν βρέθηκε."
NOT_LOOP = "Διάλεξε ένα αρχείο κίνησης για το βίντεο."
RENDERING = "Περίμενε να ολοκληρωθεί το βίντεο πριν αφαιρέσεις γραφικά."
ALPHA_LOST = "Αυτό το WebM θα εμφανίζεται χωρίς διαφάνεια, επειδή λείπει ο κατάλληλος αποκωδικοποιητής."

_ID = re.compile(r"[0-9a-f]{16}")
_IMAGE_CODEC = {"png": "png", "jpg": "mjpeg"}
_DEMUXER = {"png": "png_pipe", "jpg": "jpeg_pipe", "gif": "gif", "mp4": "mov", "mov": "mov", "webm": "matroska"}
_READ_FLAGS = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
_ALLOC_LIMIT = str(300 * 1024**2)
# Also held by the render from its lookup to job registration. No await or media subprocess holds it.
lock = threading.RLock()


class _Art(BaseModel, allow_inf_nan=False):
    id: str = Field(pattern=r"^[0-9a-f]{16}$")
    ext: Literal["png", "jpg", "gif", "mp4", "mov", "webm"]
    kind: Literal["image", "loop"]
    label: str = Field(max_length=200)
    width: int = Field(ge=1, le=8192)
    height: int = Field(ge=1, le=8192)
    alpha: bool
    seconds: float | None = Field(default=None, ge=0.2, le=MAX_LOOP_SECONDS)
    fps: float | None = Field(default=None, gt=0)
    frames: int = Field(ge=1, le=MAX_LOOP_FRAMES)
    bytes: int = Field(gt=0)
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    added_at: datetime
    decoder: Literal["libvpx", "libvpx-vp9"] | None = None
    note: str | None = Field(default=None, max_length=200)

    def public(self) -> dict:
        return self.model_dump(mode="json", exclude={"ext", "decoder"})


@dataclass(frozen=True)
class LoopArt:
    path: Path
    poster: Path
    seconds: float
    width: int
    height: int
    frames: int
    fps: float
    alpha: bool
    decoder: str | None = None

    @property
    def input_args(self) -> list[str]:
        return media_input_args(self.path.suffix[1:], self.decoder)


def media_input_args(ext: str, decoder: str | None = None) -> list[str]:
    """Use before `-i`. External media references and demuxer autodetection stay disabled."""
    demuxer = _DEMUXER[ext]
    args = ["-protocol_whitelist", "file", "-f", demuxer]
    if demuxer == "mov":
        args += ["-enable_drefs", "0"]
    if demuxer == "gif":
        args += ["-ignore_loop", "1"]
    if decoder is not None:
        args += ["-c:v", decoder]
    return args


def _reparse(info: os.stat_result) -> bool:
    return bool(getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def _folder(create: bool = False) -> Path:
    try:
        root = llm_config.data_dir().resolve()
        path = root / "set-video-art"
        try:
            info = path.lstat()
        except FileNotFoundError:
            if not create:
                return path
            root.mkdir(parents=True, exist_ok=True)
            with suppress(FileExistsError):
                path.mkdir(mode=0o700)
            info = path.lstat()
        if not stat.S_ISDIR(info.st_mode) or _reparse(info) or path.resolve(strict=True) != path:
            raise RecordingError(409, FOLDER_ERROR)
        return path
    except (OSError, RuntimeError) as error:
        raise RecordingError(409, FOLDER_ERROR) from error


def _same_folder(folder: Path, info: os.stat_result) -> bool:
    return _folder() == folder and os.path.samestat(info, folder.stat())


def _regular(info: os.stat_result, limit: int) -> bool:
    return stat.S_ISREG(info.st_mode) and not _reparse(info) and info.st_nlink == 1 and 0 < info.st_size <= limit


def _open(path: Path, limit: int) -> BinaryIO:
    try:
        before = path.lstat()
        if not _regular(before, limit):
            raise RecordingError(404, NOT_FOUND)
        fd = os.open(path, _READ_FLAGS)
        try:
            after = os.fstat(fd)
            if not _regular(after, limit) or not os.path.samestat(before, after):
                raise RecordingError(404, NOT_FOUND)
            return os.fdopen(fd, "rb")
        except BaseException:
            os.close(fd)
            raise
    except OSError as error:
        raise RecordingError(404, NOT_FOUND) from error


def _files(folder: Path, art: _Art) -> tuple[Path, Path, Path | None]:
    return (folder / f"{art.id}.{art.ext}", folder / f"{art.id}.thumb.jpg",
            folder / f"{art.id}.poster.png" if art.kind == "loop" else None)


def _load(folder: Path, art_id: str) -> _Art:
    if not _ID.fullmatch(art_id):
        raise RecordingError(404, NOT_FOUND)
    try:
        with _open(folder / f"{art_id}.json", MAX_JSON_BYTES) as stream:
            raw = stream.read(MAX_JSON_BYTES + 1)
        if len(raw) > MAX_JSON_BYTES:
            raise RecordingError(404, NOT_FOUND)
        art = _Art.model_validate_json(raw)
        image = art.ext in _IMAGE_CODEC
        if (art.id != art_id or art.added_at.utcoffset() is None or
                (art.kind == "image") != image or
                (not image and (art.seconds is None or art.fps is None or art.frames < 2))):
            raise RecordingError(404, NOT_FOUND)
        original, thumb, poster = _files(folder, art)
        info = original.lstat()
        if not _regular(info, MAX_IMAGE_BYTES if image else MAX_UPLOAD_BYTES):
            raise RecordingError(404, NOT_FOUND)
        if info.st_size != art.bytes or not _regular(thumb.lstat(), MAX_THUMB_BYTES):
            raise RecordingError(404, NOT_FOUND)
        if poster is not None and not _regular(poster.lstat(), MAX_POSTER_BYTES):
            raise RecordingError(404, NOT_FOUND)
        return art
    except (OSError, ValidationError) as error:
        raise RecordingError(404, NOT_FOUND) from error


def _items(folder: Path) -> Iterator[_Art]:
    for path in folder.glob("*.json"):
        try:
            yield _load(folder, path.stem)
        except RecordingError:
            continue


def _usage(folder: Path) -> int:
    try:
        entries = os.scandir(folder)
    except FileNotFoundError:
        return 0
    with entries:
        total = 0
        for entry in entries:
            try:
                info = entry.stat(follow_symlinks=False)
            except FileNotFoundError:
                continue
            if stat.S_ISREG(info.st_mode):
                total += info.st_size
        return total


def _check_room(folder: Path, extra: int) -> None:
    if _usage(folder) + extra > STORE_LIMIT or recorder._free_bytes(folder) - extra < recorder.MIN_FREE_TO_START:
        raise RecordingError(507, NO_ROOM)


def list_art() -> dict:
    with lock:
        folder = _folder()
        try:
            items = sorted(_items(folder), key=lambda art: (art.added_at, art.id), reverse=True)
            return {"items": [art.public() for art in items], "bytes": _usage(folder), "limit": STORE_LIMIT}
        except OSError as error:
            raise RecordingError(409, FOLDER_ERROR) from error


def loop(art_id: str) -> LoopArt:
    """Look up while holding `lock` from render validation through registration."""
    folder = _folder()
    try:
        art = _load(folder, art_id)
    except RecordingError as error:
        raise RecordingError(422, NOT_LOOP) from error
    original, _, poster = _files(folder, art)
    if poster is None or art.seconds is None or art.fps is None:
        raise RecordingError(422, NOT_LOOP)
    return LoopArt(original, poster, art.seconds, art.width, art.height, art.frames, art.fps, art.alpha, art.decoder)


def picture(art_id: str, part: str) -> tuple[BinaryIO, str]:
    with lock:
        folder = _folder()
        art = _load(folder, art_id)
        original, thumb, poster = _files(folder, art)
        if part == "thumb":
            return _open(thumb, MAX_THUMB_BYTES), "image/jpeg"
        if part != "picture":
            raise RecordingError(404, NOT_FOUND)
        if poster is not None:
            return _open(poster, MAX_POSTER_BYTES), "image/png"
        return _open(original, MAX_IMAGE_BYTES), "image/jpeg" if art.ext == "jpg" else "image/png"


def delete(art_id: str, rendering: Callable[[], bool]) -> None:
    with lock:
        if rendering():
            raise RecordingError(409, RENDERING)
        folder = _folder()
        art = _load(folder, art_id)
        files = (*_files(folder, art), folder / f"{art.id}.json")
        moved = []
        try:
            for path in files:
                if path is not None:
                    tombstone = folder / f".{uuid.uuid4().hex}.part"
                    path.replace(tombstone)
                    moved.append((tombstone, path))
        except OSError as error:
            for tombstone, path in reversed(moved):
                tombstone.replace(path)
            raise RecordingError(409, WRITE_ERROR) from error
        try:
            for tombstone, _ in moved:
                tombstone.unlink()
        except OSError as error:
            raise RecordingError(409, WRITE_ERROR) from error


def _extension(raw: bytes) -> str:
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if raw.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if raw.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    if raw.startswith(b"\x1a\x45\xdf\xa3"):
        return "webm"
    atom = raw[4:8]
    if atom == b"ftyp":
        return "mov" if raw[8:12] == b"qt  " else "mp4"
    if atom in {b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot"}:
        return "mov"
    raise RecordingError(422, INVALID_ART)


def _label(name: str) -> str:
    basename = name.replace("\\", "/").rpartition("/")[2]
    cleaned = "".join(c for c in basename if unicodedata.category(c) not in {"Cc", "Cf", "Cs"})
    return cleaned.strip()[:200] or "Γραφικά"


@contextmanager
def _process(command: list[str], timeout: float) -> Iterator[subprocess.Popen]:
    try:
        with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              creationflags=_NO_WINDOW) as proc:
            deadline = threading.Timer(timeout, proc.kill)
            deadline.start()
            try:
                yield proc
            finally:
                deadline.cancel()
                if proc.poll() is None:
                    proc.kill()
    except FileNotFoundError as error:
        raise RecordingError(409, NO_FFMPEG) from error
    except OSError as error:
        raise RecordingError(422, INVALID_ART) from error


def _run(command: list[str], limit: int) -> bytes:
    with _process(command, PROBE_TIMEOUT) as proc:
        output = proc.stdout.read(limit + 1)
        if len(output) > limit or proc.wait():
            raise RecordingError(422, INVALID_ART)
        return output


@lru_cache(maxsize=8)
def _has_decoder(ffmpeg: str, decoder: str) -> bool:
    for line in _run([ffmpeg, "-hide_banner", "-decoders"], 512 * 1024).splitlines():
        fields = line.split(maxsplit=2)
        if len(fields) == 3 and fields[0].startswith(b"V") and fields[1] == decoder.encode("ascii"):
            return True
    return False


def _probe(ffprobe: str, path: Path, ext: str) -> dict:
    raw = _run([ffprobe, "-v", "error", "-max_alloc", _ALLOC_LIMIT, "-max_pixels", str(8192**2),
                "-probesize", "5000000", "-analyzeduration", "5000000", *media_input_args(ext), "-i", str(path),
                "-select_streams", "V:0", "-show_entries",
                "stream=codec_name,width,height,pix_fmt,duration:stream_tags=alpha_mode:stream_side_data=rotation",
                "-of", "json"], 32 * 1024)
    try:
        return json.loads(raw)["streams"][0]
    except (ValueError, KeyError, TypeError, IndexError) as error:
        raise RecordingError(422, INVALID_ART) from error


def _decode_prefix(ffmpeg: str, path: Path, ext: str, decoder: str | None, max_pixels: int) -> list[str]:
    return [ffmpeg, "-hide_banner", "-v", "error", "-nostdin", "-xerror", "-max_alloc", _ALLOC_LIMIT,
            "-filter_threads", "1", "-threads", "2", "-max_pixels", str(max_pixels),
            *media_input_args(ext, decoder), "-i", str(path), "-map", "0:V:0"]


def _loop_frames(prefix: list[str]) -> tuple[int, float]:
    # Framecrc keeps each decoded frame's PTS and duration, including GIF frame delays, while outputting only a
    # small line per frame. Stop at the first timestamp/packet beyond the limits, or at the wall clock deadline.
    filters = "crop=w='if(lte(iw,3840)*lte(ih,2160),iw,0/0)':h=ih:exact=1,scale=2:2,setsar=1,format=rgba"
    command = [*prefix, "-vf", filters, "-c:v", "rawvideo", "-threads:v", "1",
               "-fps_mode", "passthrough", "-enc_time_base", "demux", "-frames:v", str(MAX_LOOP_FRAMES + 1),
               "-f", "framecrc", "pipe:1"]
    frames = 0
    end = 0
    first = None
    time_base = None
    try:
        with _process(command, DECODE_TIMEOUT) as proc:
            for line in proc.stdout:
                if line.startswith(b"#tb 0: "):
                    time_base = Fraction(line[7:].decode().strip())
                if line.startswith(b"#"):
                    continue
                _, _, pts, duration, *_ = line.split(b",")
                pts, duration = int(pts), int(duration)
                first = pts if first is None else first
                end = max(end, pts - first + duration)
                frames += 1
                if time_base is None or frames > MAX_LOOP_FRAMES or end * time_base > MAX_LOOP_SECONDS:
                    raise RecordingError(422, INVALID_LOOP)
            if proc.wait():
                raise RecordingError(422, INVALID_ART)
    except (ValueError, ZeroDivisionError) as error:
        raise RecordingError(422, INVALID_ART) from error
    seconds = float(end * time_base) if time_base is not None else 0.0
    if frames < 2 or seconds < 0.2:
        raise RecordingError(422, INVALID_LOOP)
    return frames, seconds


def _derivative(prefix: list[str], filters: str, codec: str, limit: int) -> bytes:
    contents = _run([*prefix, "-vf", filters, "-frames:v", "1", "-c:v", codec, "-threads:v", "1",
                     "-f", "image2pipe", "-fs", str(limit), "pipe:1"], limit)
    if not 0 < len(contents) <= limit:
        raise RecordingError(422, INVALID_ART)
    return contents


def _analyse(path: Path, ext: str, ffmpeg: str, ffprobe: str) -> tuple[dict, bytes, bytes | None]:
    still = ext in _IMAGE_CODEC
    max_width, max_height = (8192, 8192) if still else (3840, 2160)
    with _open(path, MAX_IMAGE_BYTES if still else MAX_UPLOAD_BYTES):
        stream = _probe(ffprobe, path, ext)
    codec = stream.get("codec_name")
    expected = _IMAGE_CODEC.get(ext, "gif" if ext == "gif" else None)
    if not codec or (expected is not None and codec != expected):
        raise RecordingError(422, INVALID_ART)
    width, height = stream.get("width", 0), stream.get("height", 0)
    if any(abs(data.get("rotation", 0)) % 180 == 90 for data in stream.get("side_data_list", [])):
        width, height = height, width
    if not (0 < width <= max_width and 0 < height <= max_height):
        raise RecordingError(422, INVALID_SIZE)
    pix_fmt = stream.get("pix_fmt", "")
    alpha = ext == "gif" or pix_fmt.startswith(("rgba", "bgra", "argb", "abgr", "yuva", "gbrap", "ya"))
    if ext == "png" and pix_fmt == "pal8":
        alpha = _png_palette_alpha(path)
    decoder = note = None
    if ext == "webm" and any(key.lower() == "alpha_mode" and str(val) == "1" for key, val in stream.get("tags", {}).items()):
        candidate = {"vp8": "libvpx", "vp9": "libvpx-vp9"}.get(codec)
        decoder = candidate if candidate and _has_decoder(ffmpeg, candidate) else None
        alpha = decoder is not None or alpha
        if not alpha:
            note = ALPHA_LOST
    prefix = _decode_prefix(ffmpeg, path, ext, decoder, max_width * max_height)
    frames, seconds, fps = 1, None, None
    poster = None
    if not still:
        try:
            duration = float(stream.get("duration", "nan"))
        except ValueError:
            duration = math.nan
        if math.isfinite(duration) and duration > MAX_LOOP_SECONDS:
            raise RecordingError(422, INVALID_LOOP)
        frames, seconds = _loop_frames(prefix)
        fps = frames / seconds
        poster = _derivative(prefix, "scale=w='min(iw,2560)':h='min(ih,1440)':force_original_aspect_ratio=decrease:flags=lanczos,format=rgba",
                             "png", MAX_POSTER_BYTES)
    thumb_filters = ("scale=w='max(1,min(320,320*iw/ih))':h='max(1,min(320,320*ih/iw))':flags=lanczos,"
                     "pad=320:ih:(ow-iw)/2:0,setsar=1,format=yuvj444p")
    thumb = _derivative(prefix, thumb_filters, "mjpeg", MAX_THUMB_BYTES)
    fields = {"ext": ext, "kind": "image" if still else "loop", "width": width, "height": height, "alpha": alpha,
              "decoder": decoder, "note": note, "frames": frames, "seconds": seconds, "fps": fps}
    return fields, thumb, poster


def _png_palette_alpha(path: Path) -> bool:
    with _open(path, MAX_IMAGE_BYTES) as stream:
        stream.seek(8)  # Skip the PNG signature. A palette transparency chunk precedes the first IDAT.
        while len(header := stream.read(8)) == 8:
            if header[4:] == b"tRNS":
                return True
            if header[4:] in {b"IDAT", b"IEND"}:
                break
            stream.seek(int.from_bytes(header[:4], "big") + 4, os.SEEK_CUR)
    return False


def _duplicate(folder: Path, digest: str) -> _Art | None:
    return next((art for art in _items(folder) if art.sha256 == digest), None)


def _publish(folder: Path, upload_path: Path, art: _Art, thumb: bytes, poster: bytes | None) -> dict:
    metadata = art.model_dump_json().encode()
    source, thumbnail, picture_path = _files(folder, art)
    derivatives = [(thumbnail, thumb)]
    if picture_path is not None and poster is not None:
        derivatives.append((picture_path, poster))
    # Metadata is renamed last. The staged source and all the derivatives are counted only once.
    derivatives.append((folder / f"{art.id}.json", metadata))
    _check_room(folder, sum(len(contents) for _, contents in derivatives))
    staged = [(upload_path, source)]
    published = []
    try:
        for target, contents in derivatives:
            temp = folder / f".{uuid.uuid4().hex}.part"
            with temp.open("xb") as stream:
                staged.append((temp, target))
                stream.write(contents)
        for temp, target in staged:
            if os.path.lexists(target):
                raise RecordingError(409, WRITE_ERROR)
            temp.replace(target)
            published.append(target)
    except BaseException:
        for target in published:
            target.unlink(missing_ok=True)
        raise
    finally:
        for temp, _ in staged:
            temp.unlink(missing_ok=True)
    return art.public()


async def upload(name: str, chunks: AsyncIterable[bytes], ffmpeg: str | None, ffprobe: str | None,
                 content_length: int | None = None) -> dict:
    if content_length is not None and content_length > MAX_UPLOAD_BYTES:
        raise RecordingError(413, TOO_LARGE)
    if not ffmpeg or not ffprobe:
        raise RecordingError(409, NO_FFMPEG)
    with lock:
        folder = _folder(create=True)
        folder_info = folder.stat()
    path = folder / f".{uuid.uuid4().hex}.upload"
    digest = hashlib.sha256()
    size = 0
    saved = False
    prefix = bytearray()
    ext = None
    try:
        with path.open("xb", buffering=0) as stream:
            saved = True
            async for chunk in chunks:
                if not chunk:
                    continue
                previous = b""
                data = memoryview(chunk)
                if ext is None:
                    before = len(prefix)
                    take = min(12 - len(prefix), len(chunk))
                    prefix.extend(data[:take])
                    if len(prefix) < 12:
                        continue
                    ext = _extension(prefix)
                    previous = bytes(prefix[:before])
                limit = MAX_IMAGE_BYTES if ext in _IMAGE_CODEC else MAX_UPLOAD_BYTES
                received = len(previous) + len(data)
                if size + received > limit or (content_length is not None and content_length > limit):
                    raise RecordingError(413, TOO_LARGE)
                with lock:
                    if not _same_folder(folder, folder_info):
                        raise RecordingError(409, FOLDER_ERROR)
                    _check_room(folder, received)
                    if (previous and stream.write(previous) != len(previous)) or stream.write(data) != len(data):
                        raise RecordingError(507, NO_ROOM)
                size += received
                digest.update(previous)
                digest.update(data)
        if ext is None:
            raise RecordingError(422, INVALID_ART)
        checksum = digest.hexdigest()
        with lock:
            duplicate = _duplicate(folder, checksum)
            if duplicate is not None:
                return duplicate.public()
        analysis = asyncio.create_task(asyncio.to_thread(_analyse, path, ext, ffmpeg, ffprobe))
        try:
            fields, thumb, poster = await asyncio.shield(analysis)
        except asyncio.CancelledError:
            # The worker may still be reading the input. Wait before unlinking it, including on Windows.
            try:
                await analysis
            except RecordingError:
                pass
            raise
        with lock:
            if not _same_folder(folder, folder_info):
                raise RecordingError(409, FOLDER_ERROR)
            duplicate = _duplicate(folder, checksum)
            if duplicate is not None:
                return duplicate.public()
            art = _Art(id=uuid.uuid4().hex[:16], label=_label(name), added_at=datetime.now(UTC), bytes=size,
                       sha256=checksum, **fields)
            return _publish(folder, path, art, thumb, poster)
    except OSError as error:
        raise RecordingError(409, WRITE_ERROR) from error
    finally:
        if saved:
            with lock:
                with suppress(OSError, RecordingError):
                    if _same_folder(folder, folder_info):
                        path.unlink(missing_ok=True)
