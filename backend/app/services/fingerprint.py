"""Acoustic fingerprinting via fpcalc / Chromaprint. Optional — no-op when the
binary is absent."""
from __future__ import annotations

import json
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from typing import Callable

from sqlmodel import Session, select

from ..models import Fingerprint, Job, Track
from .library_paths import resolve_media_path, resolve_source_path
from .media_tools import media_tools
from .sql_ids import ids_in

# The scan job's message while it fingerprints the tracks it added (frontend: translateJobMessage, firstRun.ts).
NEW_TRACKS_MESSAGE = "fingerprinting {} new tracks"


def compute(path: Path, fpcalc: str | None) -> dict | None:
    if not fpcalc:
        return None
    try:
        path = resolve_media_path(path)
        proc = media_tools.run(fpcalc, ["-json", str(path)], timeout_s=60)
    except (subprocess.TimeoutExpired, OSError, ValueError):
        return None
    if proc.returncode != 0 or not proc.stdout:
        return None
    try:
        data = json.loads(proc.stdout)
    except (json.JSONDecodeError, ValueError):
        return None
    fp = data.get("fingerprint")
    if not fp:
        return None
    return {"chromaprint": fp, "duration_seconds": data.get("duration")}


def fingerprint_track(session: Session, track: Track, fpcalc: str | None) -> bool:
    try:
        path = resolve_source_path(track.absolute_path)
    except OSError:
        return False
    result = compute(path, fpcalc)
    if result is None:
        return False
    existing = session.get(Fingerprint, track.id)
    if existing is None:
        existing = Fingerprint(track_id=track.id)
    existing.chromaprint = result["chromaprint"]
    existing.duration_seconds = result["duration_seconds"]
    existing.fingerprinted_at = datetime.now(UTC)
    session.add(existing)
    session.commit()
    return True


def fingerprint_all(session: Session, fpcalc: str | None) -> int:
    if not fpcalc:
        return 0
    tracks = session.exec(select(Track).where(Track.missing == False)).all()
    done = 0
    for tr in tracks:
        if session.get(Fingerprint, tr.id) is not None:
            continue
        if fingerprint_track(session, tr, fpcalc):
            done += 1
    return done


def fingerprint_new(session: Session, track_ids: list[int], fpcalc: str | None, *, job: Job | None = None,
                    stop: Callable[[], bool] = lambda: False, wait: Callable[[], None] = lambda: None) -> dict:
    """«Fingerprint στα νέα tracks»: a scan's own additions only (never the backlog), present and still without a
    fingerprint, one at a time. `wait` runs before each track (the decks' pause), `stop` is asked after it, so a stop
    keeps what was done. Nothing without fpcalc, quietly; a file fpcalc cannot read is skipped. The job row counts the
    step: `processed` of `total` under NEW_TRACKS_MESSAGE. `fingerprints_asked` is how many it took on."""
    if not fpcalc or not track_ids:
        return {}
    done_ids = set(session.exec(select(Fingerprint.track_id).where(ids_in(Fingerprint.track_id, track_ids))).all())
    tracks = [track for track in session.exec(select(Track).where(ids_in(Track.id, track_ids),
                                                                  Track.missing == False)  # noqa: E712
                                              .order_by(Track.id)).all() if track.id not in done_ids]
    if not tracks:
        return {}
    if job is not None:
        job.message, job.total, job.processed = NEW_TRACKS_MESSAGE.format(len(tracks)), len(tracks), 0
        session.add(job)
        session.commit()
    done = 0
    for step, track in enumerate(tracks, 1):
        wait()
        if stop():
            return {"fingerprints": done, "fingerprints_asked": len(tracks), "fingerprints_stopped": True, "stopped": True}
        if fingerprint_track(session, track, fpcalc):
            done += 1
        if job is not None:
            job.processed = step
            session.add(job)
            session.commit()
    return {"fingerprints": done, "fingerprints_asked": len(tracks)}
