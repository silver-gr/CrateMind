"""«Αφαίρεση από τη βιβλιοθήκη» (services/library_removal.py): records only, never a file.

GET and POST only: the desktop parity validator rejects PATCH. The handlers are sync on
purpose: a real removal takes a backup, which blocks for a few seconds, so they run in
the threadpool. Every message is Greek and names no internal key.
"""
from __future__ import annotations

import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session

from ..db import get_session
from ..services import library_removal
from ..services.library_removal import RemovalError

router = APIRouter(prefix="/library-removal", tags=["library-removal"])
logger = logging.getLogger(__name__)


class RemovalRequest(BaseModel):
    scope: Literal["missing", "folder", "tracks"]
    root_key: str | None = Field(default=None, max_length=200)   # scope "folder": the switched-off folder
    track_ids: list[int] | None = None                            # scope "tracks"
    deck_track_ids: list[int] = Field(default_factory=list, max_length=4)  # what the page has loaded on its decks
    dry_run: bool = False
    expected: int | None = Field(default=None, ge=0)              # the count the user confirmed
    digest: str | None = Field(default=None, max_length=64)       # the dry run's `digest`: which tracks that count was


@router.get("")
def removal_overview(session: Session = Depends(get_session)):
    return library_removal.overview(session)


def _after(session: Session, result: dict) -> None:
    """Derived data that follows a committed removal. A failure here is logged and never undoes it."""
    from ..services import artist_catalog, artwork, names_store

    if result["removed"] > result["missing"]:
        artist_catalog.rebuild_quietly(session)  # the artists' track counts (missing tracks were never counted)
    try:
        artwork.forget(result["track_ids"])      # a track id can be given out again: its cached cover must not stay
        names_store.request_run("links")         # «Καθαρά ονόματα»: the evidence of the tracks that stay changed
    except Exception:
        logger.exception("library_removal_followup_failed")


@router.post("")
def remove(req: RemovalRequest, session: Session = Depends(get_session)):
    if not req.dry_run and req.expected is None:
        raise HTTPException(422, "Λείπει ο αριθμός κομματιών που επιβεβαίωσες.")
    try:
        result = library_removal.run(
            session, req.scope, root_key=req.root_key, track_ids=req.track_ids,
            deck_track_ids=req.deck_track_ids, dry_run=req.dry_run, expected=req.expected, digest=req.digest,
        )
    except RemovalError as error:
        raise HTTPException(error.status, error.message) from error
    if result["removed"]:
        _after(session, result)
    return result
