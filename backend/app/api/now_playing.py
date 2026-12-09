"""«Now playing» for streams (services/now_playing.py): Settings shows the two files' paths; the page, while its switch
is on, sends the track heard on the master and the backend writes now-playing.txt and now-playing.json into the export
folder. Catalog reads only; no audio file, tag or djay file, and never a music folder."""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session

from ..config import get_settings
from ..db import get_session
from ..models import Track
from ..services import export_folder, now_playing

router = APIRouter(prefix="/now-playing", tags=["export"])

TOO_SOON = "Το now playing γράφεται το πολύ μία φορά το δευτερόλεπτο· ξαναδοκίμασε σε λίγο."


class NowPlayingRequest(BaseModel):
    track_id: int
    deck: Literal["A", "B"]
    started_at: datetime


@router.get("")
def read_now_playing():
    return now_playing.files(get_settings())


@router.post("")
def write_now_playing(body: NowPlayingRequest, session: Session = Depends(get_session)):
    track = session.get(Track, body.track_id)
    if track is None:
        raise HTTPException(404, "Το κομμάτι δεν βρέθηκε.")
    payload = now_playing.describe(session, track, body.deck, body.started_at)
    try:
        folder = now_playing.destination(get_settings())
        written = now_playing.write(folder, payload)
    except export_folder.ExportFolderError as error:
        raise HTTPException(error.status, error.detail) from error
    except OSError as error:
        raise HTTPException(409, f"Το now playing δεν γράφτηκε στον φάκελο εξαγωγών: {error.strerror or error}") from error
    if not written:
        raise HTTPException(429, TOO_SOON)
    return {"written": True, "txt": str(folder / now_playing.TXT_FILE), "json": str(folder / now_playing.JSON_FILE),
            "line": now_playing.line(payload["artist"], payload["title"])}
