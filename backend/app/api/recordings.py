"""Set recording («Εγγραφή»): the master bus as a WAV in the export folder.
Only the configured output folder is written to; source libraries never are."""
from __future__ import annotations

import contextlib
import sys
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlmodel import Session

from ..config import get_settings
from ..db import get_session
from ..services import export_folder, recorder, recording_review, set_video
from .export import _dest

router = APIRouter(prefix="/recordings", tags=["recordings"])

MAX_CHUNK_BYTES = 64 * 1024 * 1024
# The page's deck log (frontend/src/lib/deckEventLog.ts keeps at most 300 lines of at most 300 characters).
DECK_EVENTS_MAX = 500
DECK_EVENT_CHARS = 300


class RecordingStart(BaseModel):
    sample_rate: int = Field(ge=8000, le=192000)


class RecordingStop(BaseModel):
    """`events`: why each deck stopped or started during this recording, one line each, as the page wrote them."""
    events: list[str] = []


class RecordingConvert(BaseModel):
    file: str = Field(max_length=200)
    bitrate: int


def _candidates():
    stem = f"CrateMind-recording-{datetime.now():%Y-%m-%d_%H-%M}"
    yield _dest(f"{stem}.wav", f"{stem}.wav")
    for n in range(2, 100):
        yield _dest(f"{stem}-{n}.wav", f"{stem}-{n}.wav")


def _run(fn, *args):
    try:
        return fn(*args)
    except recorder.RecordingError as error:
        raise HTTPException(error.status, error.detail) from error


@router.post("/start")
def start_recording(req: RecordingStart):
    return _run(recorder.start, _candidates(), req.sample_rate)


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


@router.post("/convert")
def convert_recording(req: RecordingConvert):
    """A finished WAV → AAC (.m4a) in the same export folder; the WAV goes only once the AAC file checks out."""
    settings = get_settings()
    out_dir = _dest("recording.wav", "recording.wav").parent  # the guarded export folder (outside every library root)
    return _run(recorder.convert_to_aac, out_dir, req.file, req.bitrate, settings.ffmpeg, settings.ffprobe)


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
def recording_tracklist(name: str, session: Session = Depends(get_session)):
    return _run(set_video.tracklist, session, _read_folder(), name, get_settings().ffprobe)


@router.get("/files/{name}/waveform")
def recording_waveform(name: str):
    path = _run(set_video.recording_file, _read_folder(), name)
    return Response(_run(set_video.waveform_png, get_settings().ffmpeg, path), media_type="image/png",
                    headers={"Cache-Control": "no-store"})


@router.post("/files/{name}/video")
async def start_recording_video(name: str, request: Request):
    """The body is the still picture (PNG or JPEG), or empty for the recording's waveform on black."""
    raw = await request.body()
    if len(raw) > set_video.MAX_IMAGE_BYTES:
        raise HTTPException(413, set_video.BAD_IMAGE)
    settings = get_settings()
    return await run_in_threadpool(_run, set_video.start, _folder(), name, raw or None, settings.ffmpeg, settings.ffprobe)


@router.get("/video")
def recording_video_status():
    return set_video.status()


@router.delete("/video")
def stop_recording_video():
    return set_video.stop()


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
