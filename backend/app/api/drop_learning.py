"""Drops that learn from the owner's answers (services/drop_learning.py): the answer, the status and the models.

Every write acts only on CrateMind's own drop_verdicts and drop_models tables (plus an audit row), inside one
BEGIN IMMEDIATE transaction; nothing reads audio or touches a file."""
from __future__ import annotations

import math

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlmodel import Session

from ..db import get_session
from ..services import drop_learning

router = APIRouter()

BAD_TIME = "Ο χρόνος πρέπει να είναι ένας μη αρνητικός αριθμός."


class VerdictIn(BaseModel):
    start_s: float
    verdict: bool


class AdoptIn(BaseModel):
    id: int


def _time(start_s: float) -> float:
    if not math.isfinite(start_s) or start_s < 0:
        raise HTTPException(422, BAD_TIME)
    return start_s


def _run(call, *args):
    try:
        return call(*args)
    except drop_learning.LearningError as error:
        raise HTTPException(error.status, error.message) from None


@router.post("/tracks/{track_id}/drop-verdict")
def set_drop_verdict(track_id: int, body: VerdictIn, session: Session = Depends(get_session)):
    """«Ναι, είναι drop» / «Όχι, δεν είναι drop» for the main section starting there (within half a beat)."""
    return _run(drop_learning.answer, session, track_id, _time(body.start_s), body.verdict)


@router.delete("/tracks/{track_id}/drop-verdict")
def delete_drop_verdict(track_id: int, start_s: float = Query(), session: Session = Depends(get_session)):
    """«Χωρίς απάντηση»: remove every answer within half a beat of `start_s`; a round already run stays."""
    return _run(drop_learning.forget, session, track_id, _time(start_s))


@router.get("/drop-learning")
def get_drop_learning(session: Session = Depends(get_session)):
    """The counts, the models in use and the last rounds (read-only)."""
    return drop_learning.status(session)


@router.post("/drop-learning/adopt")
def adopt_drop_model(body: AdoptIn, session: Session = Depends(get_session)):
    """«Χρήση»: adopt the proposed model of the latest round."""
    return _run(drop_learning.adopt, session, body.id)


@router.post("/drop-learning/revert")
def revert_drop_model(session: Session = Depends(get_session)):
    """«Επαναφορά προηγούμενου»: swap the active and previous models (an empty slot is the analysis's own)."""
    return _run(drop_learning.revert, session)
