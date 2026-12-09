"""«Οικογένειες ήχου»: the library's sound families as the Library view shows them (services/sound_families.py)."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlmodel import Session

from ..db import get_session
from ..services import sound_families

router = APIRouter(tags=["sound-families"])


@router.get("/sound-families")
def get_sound_families(session: Session = Depends(get_session)):
    """Read-only. Each family's tracks, the facts its name is made of (sub-genre mix, BPM range, energy band, artists,
    sound traits) and the tracks nearest its centre. `measured` counts the tracks with a vector, `assigned` those the
    last clustering placed; an empty `families` with vectors means the analysis has not grouped them yet."""
    return sound_families.summary(session)
