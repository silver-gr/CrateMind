"""Scan / fingerprint / duplicate-detection job endpoints."""
from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlmodel import Session, select

from ..config import get_settings
from ..db import get_session
from ..jobs import worker
from ..models import Job, Track, TrackBeatgrid
from ..schemas import AnalyzeRequest, ScanRequest
from ..services import analysis_pending, beatgrid_detect
from ..services.bulk_edit import _scope_ids
from ..services.sql_ids import ids_in

router = APIRouter(prefix="/scan", tags=["scan"])
ACTIVE_JOB_STATUSES = ("pending", "running")


def _active_job(session: Session) -> Job | None:
    worker.recover_orphan_jobs(session)
    return session.exec(
        select(Job)
        # A names run («Καθαρά ονόματα») never blocks another job: worker.create_job stops it instead.
        .where(Job.status.in_(ACTIVE_JOB_STATUSES), Job.kind != "names")
        .order_by(Job.id.desc())
    ).first()


def _require_idle(session: Session) -> None:
    active = _active_job(session)
    if active is None:
        return
    raise HTTPException(409, f"Εκτελείται ήδη άλλη εργασία (#{active.id}). Περίμενε να ολοκληρωθεί.")


@router.post("/start")
def start_scan(req: ScanRequest, session: Session = Depends(get_session)):
    with worker.submission_lock:
        _require_idle(session)
        settings = get_settings()
        roots = req.roots or [str(r) for r in settings.roots]
        if not roots:
            if settings.away_roots:  # folders are set, none is reachable: say which, not "no folder set"
                raise HTTPException(400, "Κανένας φάκελος μουσικής δεν είναι συνδεδεμένος: "
                                    + ", ".join(settings.away_roots) + ". Σύνδεσε τον δίσκο και δοκίμασε ξανά.")
            raise HTTPException(400, "No library roots configured. Set CRATEMIND_LIBRARY_ROOTS.")
        job = worker.create_job(session, "scan")
        worker.start_scan(job.id, req.roots, mode=req.mode,
                          tempo_range=req.tempo_range, root_ranges=req.root_ranges,
                          **({"allow_mass_missing": True} if req.allow_mass_missing else {}),
                          **({"fingerprint": True} if req.fingerprint_new else {}))
        return job


@router.post("/fingerprint")
def start_fingerprint(session: Session = Depends(get_session)):
    with worker.submission_lock:
        _require_idle(session)
        if not get_settings().fpcalc:
            raise HTTPException(400, "fpcalc/Chromaprint not found on PATH.")
        job = worker.create_job(session, "fingerprint")
        worker.start_fingerprint(job.id)
        return job


def _analysis_scope(session: Session, req: AnalyzeRequest) -> list[int]:
    """The scoped track ids, without missing tracks (search compile; no DSP)."""
    ids = _scope_ids(session, req)
    return list(session.exec(
        select(Track.id).where(ids_in(Track.id, ids), Track.missing == False).order_by(Track.id)  # noqa: E712
    ).all())


def _launch_analyze(session: Session, plan: dict, force: bool, limit: int | None) -> Job:
    job = worker.create_job(session, "analyze")
    plan_path = worker.write_analysis_plan(plan)
    try:
        started = worker.start_analyze(job.id, force, limit, plan_path)
    except Exception:
        Path(plan_path).unlink(missing_ok=True)
        raise
    if not started:
        Path(plan_path).unlink(missing_ok=True)
        job.status = "error"
        job.error = "Μια ανάλυση εκτελείται ήδη."
        session.add(job)
        session.commit()
        raise HTTPException(409, job.error)
    return job


ALREADY_ANALYSED = "Το κομμάτι είναι ήδη αναλυμένο."


def _waits_for_analysis(session: Session, track_id: int) -> bool:
    """«Ανάλυση στη φόρτωση»: whether an on-load job would do anything for this track. Never analysed, or analysed
    with no CrateMind grid row (the rule of GET /tracks/{id}/grid-measured) and no decode error (the rule of
    analysis_pending: a file that never decodes is not tried at every load)."""
    track = session.get(Track, track_id)
    if track is None or track.missing:
        return False
    if track.analyzed_at is None:
        return True
    if (track.analysis_error or "").startswith("decode:"):
        return False
    return session.exec(select(TrackBeatgrid.id).where(
        TrackBeatgrid.track_id == track_id, TrackBeatgrid.source == beatgrid_detect.SOURCE)).first() is None


def _start_scoped_analyze(req: AnalyzeRequest, session: Session):
    # Scoped jobs never call providers, so their credentials are not checked.
    ids = _analysis_scope(session, req)
    if req.dry_run:
        return {"matched": len(ids)}
    if not get_settings().ffmpeg:
        raise HTTPException(400, "Δεν βρέθηκε το ffmpeg. Χρειάζεται για την ανάλυση ήχου.")
    if not ids:
        raise HTTPException(400, "Δεν βρέθηκαν κομμάτια για ανάλυση")
    if req.on_load and not _waits_for_analysis(session, ids[0]):
        # A code, so the page settles the track instead of asking at every load (a plain 409 means "busy").
        return JSONResponse(status_code=409, content={"detail": ALREADY_ANALYSED, "code": "already_analyzed"})
    _require_idle(session)
    plan = {"tempo_range": req.tempo_range, "root_ranges": req.root_ranges if req.on_load else {},
            "track_ids": ids, "scoped": True, **({"on_load": True} if req.on_load else {})}
    return _launch_analyze(session, plan, False, None)


@router.post("/analyze")
def start_analyze(req: AnalyzeRequest, session: Session = Depends(get_session)):
    with worker.submission_lock:
        if req.scoped:
            return _start_scoped_analyze(req, session)
        settings = get_settings()
        if not settings.ffmpeg:
            raise HTTPException(400, "Δεν βρέθηκε το ffmpeg. Χρειάζεται για την ανάλυση ήχου.")
        providers = req.parts is None or "tempo" in req.parts      # only the BPM part asks them
        if (
            providers
            and settings.getsongbpm_enabled
            and settings.getsongbpm_bulk_enabled
            and not settings.getsongbpm_api_key
        ):
            raise HTTPException(
                400,
                "GetSongBPM is enabled but CRATEMIND_GETSONGBPM_API_KEY is missing.",
            )
        if providers and settings.cyanite_enabled and not settings.cyanite_access_token:
            raise HTTPException(
                400,
                "Cyanite is enabled but CRATEMIND_CYANITE_ACCESS_TOKEN is missing.",
            )
        active = _active_job(session)
        if active is not None:
            running_job_id = worker.active_analyze_job_id()
            # Chosen parts never join a job that may do other ones.
            if req.parts is None and active.kind == "analyze" and running_job_id == active.id:
                return active
            raise HTTPException(409, f"Εκτελείται ήδη άλλη εργασία (#{active.id}). Περίμενε να ολοκληρωθεί.")
        plan = {"tempo_range": req.tempo_range, "root_ranges": req.root_ranges,
                "track_ids": None, "scoped": False, **({} if req.parts is None else {"parts": req.parts})}
        return _launch_analyze(session, plan, req.force, req.limit)


@router.post("/analyze/{job_id}/stop")
def stop_analyze(job_id: int, session: Session = Depends(get_session)):
    """Ask a running BPM/key analysis to stop after the tracks it is on; their results and earlier ones stay saved."""
    job = session.get(Job, job_id)
    if job is None:
        raise HTTPException(404, "Η εργασία δεν βρέθηκε.")
    if job.kind != "analyze" or not worker.request_analysis_stop(job_id):
        raise HTTPException(409, "Αυτή η εργασία δεν είναι ανάλυση σε εξέλιξη.")
    return job


@router.post("/{job_id}/stop")
def stop_scan(job_id: int, session: Session = Depends(get_session)):
    """Ask a running scan to stop: the walk ends before its next file and the analysis of its new tracks after
    the tracks it is on. What was read and analysed stays saved, and a walk that did not finish marks nothing missing."""
    job = session.get(Job, job_id)
    if job is None:
        raise HTTPException(404, "Η εργασία δεν βρέθηκε.")
    if job.kind != "scan" or not worker.request_scan_stop(job_id):
        raise HTTPException(409, "Αυτή η εργασία δεν είναι σάρωση σε εξέλιξη.")
    return job


@router.get("/analysis-pending")
def analysis_pending_count(session: Session = Depends(get_session)):
    """How many tracks wait for work «Ανάλυση · μόνο νέα» would do (services/analysis_pending.py): a count, read-only."""
    return analysis_pending.pending(session)


@router.get("/analysis-parts")
def analysis_parts(session: Session = Depends(get_session)):
    """How many tracks wait in each part of «Ανάλυση · μόνο νέα», for the window that starts it: read-only."""
    return analysis_pending.parts(session)


@router.post("/duplicates")
def start_duplicate_detection(session: Session = Depends(get_session)):
    with worker.submission_lock:
        _require_idle(session)
        job = worker.create_job(session, "duplicate_scan")
        worker.start_duplicates(job.id)
        return job


@router.get("/status")
def scan_status(job_id: int | None = None, session: Session = Depends(get_session)):
    worker.recover_orphan_jobs(session)
    if job_id is not None:
        job = session.get(Job, job_id)
        if job is None:
            raise HTTPException(404, "job not found")
        return job
    active = _active_job(session)
    # A names run follows every scan within seconds; it must not replace the scan's final message here.
    return active or session.exec(select(Job).where(Job.kind != "names").order_by(Job.id.desc())).first()
