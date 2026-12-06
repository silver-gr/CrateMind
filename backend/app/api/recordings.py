"""Set recording («Εγγραφή»): the master bus as a WAV in the export folder.
Only the configured output folder is written to; source libraries never are."""
from __future__ import annotations

import contextlib
import sys
from datetime import datetime

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from ..config import get_settings
from ..services import recorder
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
