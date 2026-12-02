"""djay beatgrid import (read-only on djay's files) and the stored beatgrid."""
from __future__ import annotations

import json

import numpy as np
from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from .. import config
from ..db import get_session
from ..jobs import worker
from ..models import AuditLog, Job, Track, TrackBeatgrid, TrackStructure
from ..services import audit, beatgrid_detect, djay_import
from .scan import _require_idle

router = APIRouter(tags=["djay"])


@router.get("/import/djay")
def djay_import_status(session: Session = Depends(get_session)):
    job = session.exec(select(Job).where(Job.kind == "djay_import").order_by(Job.id.desc())).first()
    last = session.exec(select(AuditLog).where(AuditLog.action == "djay_import")
                        .order_by(AuditLog.id.desc())).first()
    library, metadata = djay_import.resolve_sources(config.get_settings())  # looked up per call, never bound at import
    return {
        "sources": {"library": str(library), "metadata": str(metadata)},
        "mac_only": djay_import.mac_only(library, metadata),
        "job": job,
        "report": json.loads(last.after_json) if last and last.after_json else None,
        "report_at": last.created_at if last else None,
        "grids": len(session.exec(select(TrackBeatgrid.id).where(
            TrackBeatgrid.source == djay_import.SOURCE)).all()),
    }


@router.post("/import/djay")
def start_djay_import(session: Session = Depends(get_session)):
    with worker.submission_lock:
        _require_idle(session)
        job = worker.create_job(session, "djay_import")
        worker.start_djay_import(job.id)
        return job


@router.delete("/import/djay")
def remove_djay_beatgrids(session: Session = Depends(get_session)):
    """«Αφαίρεση beatgrid djay»: deletes only the source='djay' rows."""
    with worker.submission_lock:
        _require_idle(session)
        removed = djay_import.remove_djay_beatgrids(session)
        audit.log(session, "djay_import_remove", "djay", None, after={"removed": removed})
        return {"removed": removed}


@router.get("/tracks/{track_id}/beatgrid")
def get_track_beatgrid(track_id: int, session: Session = Depends(get_session)):
    track = session.get(Track, track_id)
    if track is None:
        raise HTTPException(404, "track not found")
    rows = session.exec(select(TrackBeatgrid).where(TrackBeatgrid.track_id == track_id)
                        .order_by(TrackBeatgrid.id)).all()
    djay = next((r for r in rows if r.source == djay_import.SOURCE and not r.edited and r.anchor_s is not None), None)
    own = next((r for r in rows if r.source == beatgrid_detect.SOURCE and r.anchor_s is not None
                and (r.confidence or 0) >= beatgrid_detect.MIN_CONFIDENCE), None)
    # CrateMind's own grid comes first when it is confident (measured: docs/BEATGRID_DETECTION.md).
    # A row from before the detector followed timing jumps and tempo changes is one steady grid:
    # until the next analysis replaces it, djay's flexible grid still goes ahead of it.
    current = own is not None and (own.source_version or 0) >= beatgrid_detect.LISTS_SINCE
    row = own if current else (djay if djay is not None and not djay.straight else own or djay)
    if row is None:
        raise HTTPException(404, "beatgrid not found")
    return {
        "track_id": track_id, "source": row.source, "source_uuid": row.source_uuid,
        "bpm": row.bpm, "straight": row.straight, "anchor_s": row.anchor_s,
        "first_downbeat_index": row.first_downbeat_index,
        "beats": (np.frombuffer(row.beats, dtype="<f4").astype(float).tolist()
                  if row.beats is not None else None),
        "residual_ms": row.residual_ms, "confidence": row.confidence,
        # The bar line's share of CrateMind's bar vote; None for djay and for rows measured before it was stored.
        "downbeat_confidence": row.downbeat_confidence,
        "key_index": row.key_index, "source_version": row.source_version,
        "imported_at": row.imported_at,
        # Phrase lines belong to CrateMind's own grid: they are sent only with it.
        "phrases": _phrases(session, track_id) if row.source == beatgrid_detect.SOURCE else None,
    }


def _phrases(session: Session, track_id: int) -> list[float] | None:
    """The track's phrase lines in seconds (services/track_structure.py), None when it has no structure."""
    data = session.exec(select(TrackStructure.data).where(TrackStructure.track_id == track_id)).first()
    return json.loads(data)["phrases"] if data else None
