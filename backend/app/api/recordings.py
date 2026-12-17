"""Set recording («Εγγραφή»): the master bus as WAV or AAC in the export folder.
Only the configured output folder is written to; source libraries never are."""
from __future__ import annotations

import contextlib
import re
import sys
from collections.abc import AsyncIterator
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from python_multipart import MultipartParser
from python_multipart.exceptions import MultipartParseError
from python_multipart.multipart import parse_options_header
from sqlmodel import Session
from starlette.requests import ClientDisconnect

from ..config import get_settings
from ..db import get_session
from ..services import export_folder, recorder, recording_review, set_video, set_video_art
from .export import _dest

router = APIRouter(prefix="/recordings", tags=["recordings"])

MAX_CHUNK_BYTES = 64 * 1024 * 1024
# The page's deck log (frontend/src/lib/deckEventLog.ts keeps at most 300 lines of at most 300 characters).
DECK_EVENTS_MAX = 500
DECK_EVENT_CHARS = 300
MAX_VIDEO_MULTIPART_BYTES = 52 * 1024 * 1024
MAX_VIDEO_FIELD_BYTES = 64
VIDEO_IMAGES = {b"back", b"front"}
VIDEO_FIELDS = {b"ground", b"box", b"box_rect", b"every"}
BAD_VIDEO_FORM = "Τα στοιχεία για το κινούμενο βίντεο δεν είναι έγκυρα."
BIG_VIDEO_FORM = "Τα αρχεία για το κινούμενο βίντεο ξεπερνούν το όριο των 52 MB."
ART_HEADERS = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}


class RecordingStart(BaseModel):
    sample_rate: int = Field(ge=8000, le=192000)
    format: Literal["wav", "aac"] = "wav"  # AAC is written live by an ffmpeg child (services/recorder.py)


class RecordingStop(BaseModel):
    """`events`: why each deck stopped or started during this recording, one line each, as the page wrote them."""
    events: list[str] = []


def _run(fn, *args):
    try:
        return fn(*args)
    except recorder.RecordingError as error:
        raise HTTPException(error.status, error.detail) from error


@router.post("/start")
def start_recording(req: RecordingStart):
    settings = get_settings()
    folder = _dest("recording.wav", "recording.wav").parent  # the guarded export folder (outside every library root)
    log = settings.db_file.parent / "cache" / "recorder-ffmpeg.log"  # the encoder's stderr, never the backend's own
    with contextlib.suppress(OSError):  # a log is never a reason to refuse REC
        log.parent.mkdir(parents=True, exist_ok=True)
    return _run(recorder.start, folder, req.sample_rate, req.format, settings.ffmpeg, log)


@router.post("/{rid}/chunk")
async def append_chunk(rid: str, request: Request, seq: int = Query(ge=0)):
    raw = await request.body()
    if len(raw) > MAX_CHUNK_BYTES:
        raise HTTPException(413, "Πολύ μεγάλο κομμάτι ήχου.")
    return await run_in_threadpool(_run, recorder.append, rid, seq, raw)


def _log_deck_events(file: str, events: list[str]) -> None:
    """The lines go to stderr, which the desktop shell copies into cratemind.log (a terminal in the web runner).
    One line each: a control character would let a line pose as another, so each becomes a space."""
    if not events:
        return
    lines = [f"CrateMind decks: {len(events)} deck events during {file}"]
    for event in events[-DECK_EVENTS_MAX:]:
        text = "".join(ch if ch.isprintable() else " " for ch in event[:DECK_EVENT_CHARS])
        lines.append(f"CrateMind decks: {text}")
    print("\n".join(lines), file=sys.stderr, flush=True)


@router.post("/{rid}/stop")
def stop_recording(rid: str, req: RecordingStop | None = None):
    # Printed only once the file is closed: a retried stop then answers 404 and prints nothing twice.
    status = _run(recorder.stop, rid)
    if req is not None:
        with contextlib.suppress(OSError, ValueError):  # a closed stderr never fails a stop that went through
            _log_deck_events(str(status.get("file", "")), req.events)
    return status


# «Πακέτο για YouTube» (services/set_video.py): the tracklist as chapters and an MP4 of a finished recording. A
# recording is named by its file name in the export folder, never by a path; the MP4 is a new file beside it.

def _folder():
    """For the video: the guarded export folder it writes into (made when it is the app's own and missing)."""
    return _dest("recording.wav", "recording.wav").parent


def _read_folder():
    """For the routes that only read: the same folder, never made, and a chosen folder that is away is a 409."""
    try:
        return export_folder.for_reading(get_settings())
    except export_folder.ExportFolderError as error:
        raise HTTPException(error.status, error.detail) from error


@router.get("/files")
def list_recording_files():
    return set_video.list_recordings(_read_folder(), get_settings().ffprobe)


@router.get("/files/{name}/tracklist")
def recording_tracklist(name: str, shift: str = "0", session: Session = Depends(get_session)):
    try:
        seconds = float(shift)
    except ValueError as error:
        raise HTTPException(422, set_video.BAD_SHIFT) from error
    if not -3600 <= seconds <= 3600:
        raise HTTPException(422, set_video.BAD_SHIFT)
    return _run(set_video.tracklist, session, _read_folder(), name, get_settings().ffprobe, seconds)


@router.get("/files/{name}/envelope")
def recording_envelope(name: str, response: Response):
    settings = get_settings()
    path = _run(set_video.recording_file, _read_folder(), name)
    response.headers["Cache-Control"] = "no-store"
    return _run(set_video.envelope, settings.ffmpeg, path, settings.db_file.parent)


def _content_length(request: Request, limit: int, too_large: str) -> int | None:
    length = request.headers.get("content-length")
    if length is None:
        return None
    if not length.isascii() or not length.isdecimal():
        raise HTTPException(422, "Το δηλωμένο μέγεθος του αρχείου δεν είναι έγκυρο.")
    # Compare digits before converting so even a very large declared length is refused early.
    digits = length.lstrip("0") or "0"
    maximum = str(limit)
    if (len(digits), digits) > (len(maximum), maximum):
        raise HTTPException(413, too_large)
    return int(digits)


async def _limited_body(request: Request, limit: int, too_large: str) -> AsyncIterator[bytes]:
    size = 0
    try:
        async for chunk in request.stream():
            size += len(chunk)
            if size > limit:
                raise HTTPException(413, too_large)
            if chunk:
                yield chunk
    except ClientDisconnect as error:
        raise HTTPException(400, "Η αποστολή του αρχείου διακόπηκε.") from error


def _animation_fields(parts: dict[bytes, bytes]) -> set_video.Animation:
    ground, box, rect, every = (parts.get(field) for field in (b"ground", b"box", b"box_rect", b"every"))
    if not (parts.get(b"back") and parts.get(b"front") and (ground or box)):
        raise HTTPException(422, BAD_VIDEO_FORM)
    if any(value is not None and not re.fullmatch(rb"[0-9a-f]{16}", value) for value in (ground, box)):
        raise HTTPException(422, BAD_VIDEO_FORM)
    if (box is None) != (rect is None) or (ground is None) != (every is None):
        raise HTTPException(422, BAD_VIDEO_FORM)
    box_rect = None
    if rect is not None:
        if not re.fullmatch(rb"[0-9]+(?:,[0-9]+){3}", rect):
            raise HTTPException(422, BAD_VIDEO_FORM)
        x, y, width, height = map(int, rect.split(b","))
        box_rect = (x, y, width, height)
    if every is not None and every not in (b"120", b"300"):
        raise HTTPException(422, BAD_VIDEO_FORM)
    return set_video.Animation(
        back=parts[b"back"], front=parts[b"front"], ground=ground.decode() if ground else None,
        box=box.decode() if box else None, box_rect=box_rect, every=int(every) if every else None,
    )


async def _animated_video(request: Request, boundary: bytes) -> set_video.Animation:
    _content_length(request, MAX_VIDEO_MULTIPART_BYTES, BIG_VIDEO_FORM)
    if not re.fullmatch(rb"[0-9A-Za-z'()+_,./:=? -]{1,70}", boundary) or boundary.endswith(b" "):
        raise HTTPException(422, BAD_VIDEO_FORM)

    # Parse directly from the bounded stream. Each part is limited before saving its bytes in memory.
    parts: dict[bytes, bytes] = {}
    header = bytearray()
    value = bytearray()
    name = b""
    part = bytearray()
    ended = False

    def part_begin():
        nonlocal name
        name = b""

    def header_field(data: bytes, start: int, end: int):
        header.extend(memoryview(data)[start:end])

    def header_value(data: bytes, start: int, end: int):
        value.extend(memoryview(data)[start:end])

    def header_end():
        nonlocal name
        if header.lower() == b"content-disposition":
            disposition, options = parse_options_header(bytes(value))
            field = options.get(b"name", b"")
            if (name or disposition != b"form-data" or field in parts
                    or not (field in VIDEO_IMAGES or field in VIDEO_FIELDS)
                    or (field in VIDEO_FIELDS and b"filename" in options)):
                raise HTTPException(422, BAD_VIDEO_FORM)
            name = field
        header.clear()
        value.clear()

    def headers_finished():
        if not name:
            raise HTTPException(422, BAD_VIDEO_FORM)

    def part_data(data: bytes, start: int, end: int):
        is_image = name in VIDEO_IMAGES
        limit = set_video.MAX_IMAGE_BYTES if is_image else MAX_VIDEO_FIELD_BYTES
        if len(part) + end - start > limit:
            detail = set_video.BAD_IMAGE if is_image else "Ένα πεδίο για το κινούμενο βίντεο είναι πολύ μεγάλο."
            raise HTTPException(413, detail)
        part.extend(memoryview(data)[start:end])

    def part_end():
        parts[name] = bytes(part)
        part.clear()

    def form_end():
        nonlocal ended
        ended = True

    parser = MultipartParser(boundary, callbacks={
        "on_part_begin": part_begin, "on_header_field": header_field, "on_header_value": header_value,
        "on_header_end": header_end, "on_headers_finished": headers_finished, "on_part_data": part_data,
        "on_part_end": part_end, "on_end": form_end,
    })
    try:
        async for chunk in _limited_body(request, MAX_VIDEO_MULTIPART_BYTES, BIG_VIDEO_FORM):
            if not ended:
                parser.write(chunk)
        parser.finalize()
    except (MultipartParseError, ValueError) as error:
        raise HTTPException(422, BAD_VIDEO_FORM) from error
    if not ended:  # finalize() does not detect a truncated body in the pinned parser.
        raise HTTPException(422, BAD_VIDEO_FORM)
    return _animation_fields(parts)


@router.post("/files/{name}/video")
async def start_recording_video(name: str, request: Request):
    """Receive the still picture, or two PNG layers and the fields for one or two loops."""
    content_type, options = parse_options_header(request.headers.get("content-type"))
    if content_type == b"multipart/form-data":
        image = await _animated_video(request, options.get(b"boundary", b""))
    else:
        _content_length(request, set_video.MAX_IMAGE_BYTES, set_video.BAD_IMAGE)
        raw = bytearray()
        async for chunk in _limited_body(request, set_video.MAX_IMAGE_BYTES, set_video.BAD_IMAGE):
            raw.extend(chunk)
        if not raw:
            raise HTTPException(422, "Πρόσθεσε μια εικόνα για το βίντεο.")
        image = bytes(raw)
        raw.clear()
    settings = get_settings()
    return await run_in_threadpool(_run, set_video.start, _folder(), name, image, settings.ffmpeg, settings.ffprobe)


@router.get("/video")
def recording_video_status():
    return set_video.status()


@router.delete("/video")
def stop_recording_video():
    return set_video.stop()


@router.get("/art")
def list_video_art():
    return _run(set_video_art.list_art)


@router.post("/art")
async def add_video_art(request: Request, name: str = ""):
    settings = get_settings()
    length = _content_length(request, set_video_art.MAX_UPLOAD_BYTES, set_video_art.TOO_LARGE)
    try:
        return await set_video_art.upload(name, request.stream(), settings.ffmpeg, settings.ffprobe, length)
    except recorder.RecordingError as error:
        raise HTTPException(error.status, error.detail) from error
    except ClientDisconnect as error:
        raise HTTPException(400, "Η αποστολή του αρχείου διακόπηκε.") from error


@router.get("/art/{id}")
def video_art_picture(id: str, part: str = "thumb"):
    if part not in {"thumb", "picture"}:
        raise HTTPException(422, "Διάλεξε μικρογραφία ή εικόνα.")
    picture, mime = _run(set_video_art.picture, id, part)
    with picture:
        raw = picture.read(set_video_art.MAX_IMAGE_BYTES + 1)
    if len(raw) > set_video_art.MAX_IMAGE_BYTES:
        raise HTTPException(404, set_video_art.NOT_FOUND)
    return Response(raw, media_type=mime, headers=ART_HEADERS)


@router.delete("/art/{id}", status_code=204)
def remove_video_art(id: str):
    _run(set_video_art.delete, id, set_video.rendering)
    return Response(status_code=204)


# «Αναφορά ηχογράφησης» (services/recording_review.py): a finished recording measured once (read-only), its report
# built on every read from that measurement and the plays inside its time window. A recording is named by its file
# name in the export folder, never by a path; the measurement is kept in CrateMind's own cache folder.

def _review_folder():
    """The export folder as it is now, only read: never made, and a chosen folder that is away is a 409."""
    folder = export_folder.current(get_settings())
    if not folder.is_dir():
        if export_folder.chosen(get_settings()) is not None:
            raise HTTPException(409, export_folder.AWAY.format(folder=folder))
        return None
    return folder.resolve()


@router.get("/reviews")
def list_recording_reviews():
    folder = _review_folder()
    return {"recordings": [] if folder is None else recording_review.list_recordings(folder, get_settings().ffprobe)}


@router.get("/review-job")
def recording_review_status():
    return recording_review.status()


@router.delete("/review-job")
def stop_recording_review():
    return recording_review.stop()


@router.get("/reviews/{name}")
def recording_review_report(name: str, session: Session = Depends(get_session)):
    folder = _review_folder()
    if folder is None:
        raise HTTPException(404, recording_review.NOT_FOUND)
    return _run(recording_review.report, session, folder, name, get_settings().ffprobe)


@router.post("/reviews/{name}")
def start_recording_review(name: str):
    folder = _review_folder()
    if folder is None:
        raise HTTPException(404, recording_review.NOT_FOUND)
    settings = get_settings()
    return _run(recording_review.start, folder, name, settings.ffmpeg, settings.ffprobe)
