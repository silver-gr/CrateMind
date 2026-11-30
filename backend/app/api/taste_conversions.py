"""Optional conversions from retired profile fields (services/taste_conversions.py).

GET and POST only: the desktop parity validator rejects PATCH. The handlers are
sync on purpose: a real run takes a backup, which blocks for a few seconds, so
they run in the threadpool. Every message is Greek and names no internal key.
"""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session

from ..db import get_session
from ..services import taste_conversions
from ..services.taste_conversions import ConversionError

router = APIRouter(prefix="/taste-conversions", tags=["taste-conversions"])


class ConversionRequest(BaseModel):
    profile: str = Field(max_length=20)   # the page's library profile; the backend does not know it
    dry_run: bool = False
    expected: Optional[int] = Field(default=None, ge=0)  # the count the DJ confirmed


def _check(req: ConversionRequest) -> None:
    if req.profile != "dj":
        raise HTTPException(409, "Οι μετατροπές παλιών πεδίων υπάρχουν μόνο στο προφίλ DJ.")
    if not req.dry_run and req.expected is None:
        raise HTTPException(422, "Λείπει ο αριθμός κομματιών που επιβεβαίωσες.")


@router.get("")
def get_conversions(session: Session = Depends(get_session)):
    return taste_conversions.overview(session)


@router.post("/batches/{batch_id}/undo")
def undo_conversion(batch_id: int, req: ConversionRequest, session: Session = Depends(get_session)):
    _check(req)
    try:
        return taste_conversions.undo(session, batch_id, dry_run=req.dry_run, expected=req.expected)
    except ConversionError as error:
        raise HTTPException(error.status, error.message) from error


@router.post("/{kind}")
def run_conversion(kind: str, req: ConversionRequest, session: Session = Depends(get_session)):
    _check(req)
    try:
        return taste_conversions.run(session, kind, dry_run=req.dry_run, expected=req.expected)
    except ConversionError as error:
        raise HTTPException(error.status, error.message) from error
