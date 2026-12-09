"""«Now playing» for streams (services/now_playing.py): Settings shows the two files' paths; the page, while its switch
is on, sends the track heard on the master and the backend writes now-playing.txt and now-playing.json into the export
folder. Catalog reads only; no audio file, tag or djay file, and never a music folder."""
from __future__ import annotations

import errno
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


_CAUSES = {
    errno.ENOSPC: "Ο δίσκος του φακέλου εξαγωγών είναι γεμάτος.",
    errno.EDQUOT: "Ο δίσκος του φακέλου εξαγωγών είναι γεμάτος.",
    errno.EACCES: "Ο φάκελος εξαγωγών δεν επιτρέπει εγγραφή.",
    errno.EPERM: "Ο φάκελος εξαγωγών δεν επιτρέπει εγγραφή.",
    errno.EROFS: "Ο φάκελος εξαγωγών είναι μόνο για ανάγνωση.",
    errno.ENOENT: "Ο φάκελος εξαγωγών δεν βρέθηκε.",
}


def write_failure(error: OSError) -> str:
    """The Greek cause of a failed write; never the system's own English text, a number or a path. The page puts
    «Το now playing δεν γράφτηκε:» in front."""
    return _CAUSES.get(error.errno, "Ο φάκελος εξαγωγών δεν δέχτηκε την εγγραφή.")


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
        raise HTTPException(409, write_failure(error)) from None
    if not written:
        raise HTTPException(429, TOO_SOON)
    return {"written": True, "txt": str(folder / now_playing.TXT_FILE), "json": str(folder / now_playing.JSON_FILE),
            "line": now_playing.line(payload["artist"], payload["title"])}
