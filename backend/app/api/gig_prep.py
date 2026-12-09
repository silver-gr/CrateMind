"""Set Builder › «Προετοιμασία gig…»: the set's checklist and «Αντιγραφή σε φάκελο / USB».

GET /sets/{id}/gig-check reads (services/gig_prep.py). The copy (services/gig_copy.py) only reads the set's audio
files and creates new files in a new folder of the export folder or of a folder picked through the shell's dialog,
which the page never names: POST /gig-copy/pick asks for the dialog and keeps the folder in the backend. GET
/sets/{id}/gig-copy/plan says what a copy would do and writes nothing; POST /sets/{id}/gig-copy starts it; GET
/gig-copy follows it and POST /gig-copy/stop stops it.
"""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlmodel import Session

from ..db import get_session
from ..services import gig_copy
from ..services.gig_prep import gig_check

router = APIRouter(tags=["sets"])


class CopyRequest(BaseModel):
    destination: Literal["export", "picked"] = "export"
    numbered: bool = True


def _run(fn, *args):
    try:
        return fn(*args)
    except gig_copy.GigCopyError as error:
        raise HTTPException(error.status, error.detail) from error


@router.get("/sets/{set_id}/gig-check")
def read_gig_check(set_id: int, session: Session = Depends(get_session)):
    return gig_check(session, set_id)


@router.post("/gig-copy/pick")
def pick_folder(request: Request):
    protocol = getattr(request.app.state, "parent_protocol", None)
    try:
        return _run(gig_copy.pick, protocol)
    except (ValueError, TimeoutError) as error:
        raise HTTPException(503, str(error)) from error


@router.get("/sets/{set_id}/gig-copy/plan")
def copy_plan(set_id: int, destination: Literal["export", "picked"] = "export", numbered: bool = True,
              session: Session = Depends(get_session)):
    return _run(gig_copy.plan, session, set_id, destination, numbered)


@router.post("/sets/{set_id}/gig-copy")
def start_copy(set_id: int, body: CopyRequest, session: Session = Depends(get_session)):
    return _run(gig_copy.start, session, set_id, body.destination, body.numbered)


@router.get("/gig-copy")
def copy_status():
    return {"job": gig_copy.status()}


@router.post("/gig-copy/stop")
def stop_copy():
    return {"job": gig_copy.stop()}
