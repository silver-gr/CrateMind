"""«Εισαγωγή από Traktor · key»: read-only import of Traktor's keys (services/traktor_import.py)."""
from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlmodel import Session, select

from .. import config
from ..db import get_session
from ..models import AuditLog, Track
from ..jobs import worker
from ..services import audit, traktor_import
from .scan import _require_idle

router = APIRouter(tags=["traktor"])


@router.get("/import/traktor")
def traktor_import_status(session: Session = Depends(get_session)):
    """What the Settings card shows: the last import's counts and time, and how many tracks hold a Traktor key.
    Reads the catalog only: it never looks for Traktor's folder (on macOS that alone can ask for Documents)."""
    last = session.exec(select(AuditLog).where(AuditLog.action == "traktor_import")
                        .order_by(AuditLog.id.desc())).first()
    return {
        "report": json.loads(last.after_json) if last and last.after_json else None,
        "report_at": last.created_at if last else None,
        "keys": session.exec(select(func.count()).select_from(Track).where(Track.key_traktor.is_not(None))).one(),
    }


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
