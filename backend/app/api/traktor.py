"""«Εισαγωγή από Traktor · key»: read-only import of Traktor's keys (services/traktor_import.py)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session

from .. import config
from ..db import get_session
from ..jobs import worker
from ..services import audit, traktor_import
from .scan import _require_idle

router = APIRouter(tags=["traktor"])


@router.post("/import/traktor")
def import_traktor_keys(session: Session = Depends(get_session)):
    """Reads a private copy of Traktor's collection.nml and writes only tracks.key_traktor. Refused while a
    scan, analysis or other job runs, like the djay import."""
    with worker.submission_lock:
        _require_idle(session)
        try:
            report = traktor_import.run_import(session, settings=config.get_settings())
        except traktor_import.TraktorImportError as exc:
            raise HTTPException(400, str(exc)) from exc
        audit.log(session, "traktor_import", "traktor", None, after=report)
        return report
