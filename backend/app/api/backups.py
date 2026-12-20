"""Settings › «Αντίγραφα ασφαλείας»: the kept backup bundles and restoring one (desktop app only).

The request changes nothing in the library: `services/restore.py` checks the bundle, keeps a copy of the present
library and leaves an intent that the next start carries out before any database is opened. The web runner answers
501 on every route here.
"""
from __future__ import annotations

import uuid
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlmodel import Session

from ..config import get_settings
from ..db import get_session
from ..jobs import worker
from ..runtime_profile import RuntimeProfile, get_runtime_profile
from ..services import gig_copy, milkdrop_presets, mix_log, music_mirror, names_store, recorder, restore, set_video
from ..services.active_dataset import resolve_active_dataset
from .scan import _active_job

router = APIRouter(prefix="/backups", tags=["backups"])

DESKTOP_ONLY = "Η επαναφορά αντιγράφου ασφαλείας γίνεται μόνο από την εφαρμογή desktop."
BUSY_JOB = "Τρέχει σάρωση, ανάλυση ή άλλη εργασία. Περίμενε να τελειώσει ή σταμάτησέ τη, και δοκίμασε ξανά."
BUSY_NAMES = "Τρέχει ενημέρωση των καθαρών ονομάτων. Περίμενε να τελειώσει και δοκίμασε ξανά."
BUSY_RECORDING = "Γίνεται εγγραφή. Σταμάτησέ την πρώτα και δοκίμασε ξανά."
BUSY_VIDEO = "Φτιάχνεται βίντεο για YouTube. Περίμενε να τελειώσει ή σταμάτησέ το, και δοκίμασε ξανά."
BUSY_GIG_COPY = "Γίνεται αντιγραφή set σε φάκελο. Περίμενε να τελειώσει ή σταμάτησέ την, και δοκίμασε ξανά."
BUSY_MUSIC_COPY = "Γίνεται αντίγραφο μουσικής σε άλλο δίσκο. Περίμενε να τελειώσει ή σταμάτησέ το, και δοκίμασε ξανά."
BUSY_MILKDROP = "Γίνεται λήψη presets του MilkDrop. Περίμενε να τελειώσει ή σταμάτησέ τη, και δοκίμασε ξανά."


def work_a_restart_cuts() -> str | None:
    """Why the service must not restart now, in Greek: a set recording, or a file job that has no `jobs` row and would
    be cut short. Asked by the restore here, a music-folder change (desktop_runtime/server.py) and an import of a whole
    library (desktop_runtime/exchange_control.py)."""
    if mix_log.busy():
        return "Αποθηκεύεται καταγραφή μίξης. Δοκίμασε ξανά σε λίγο."
    if recorder.active() or recorder.finishing():  # the restart would cut its file's close short
        return BUSY_RECORDING
    if set_video.rendering():
        return BUSY_VIDEO
    if gig_copy.running():
        return BUSY_GIG_COPY
    if music_mirror._running():  # copying or checking (native_actions._work_running)
        return BUSY_MUSIC_COPY
    if milkdrop_presets.running():  # (native_actions._work_running)
        return BUSY_MILKDROP
    return None


def _root() -> Path:
    settings = get_settings()
    if get_runtime_profile() is not RuntimeProfile.DESKTOP_CORE or not settings.dataset_root:
        raise HTTPException(501, DESKTOP_ONLY)
    return Path(settings.dataset_root).expanduser().resolve()


@router.get("")
def list_backups():
    """The kept bundles, newest first, with a waiting restore and the last start's outcome. Reads only."""
    root = _root()
    return {
        "backups": restore.list_bundles(root),
        "folder": str(root / "backups"),
        "identity": resolve_active_dataset(root).identity_path is not None,
        "pending": restore.pending(root),
        "outcome": restore.outcome(root),
        "pin_unreadable": restore.pin_unreadable(root),
    }


@router.post("/{name}/restore")
def request_restore(name: str, request: Request, tasks: BackgroundTasks, session: Session = Depends(get_session)):
    """«Επαναφορά»: check the bundle, keep the present library, then restart so the start-up makes the swap."""
    root = _root()
    with worker.submission_lock:  # no job starts between the check and the written intent
        if _active_job(session) is not None:
            raise HTTPException(409, BUSY_JOB)
        if names_store.run_state()["state"] != "idle":
            raise HTTPException(409, BUSY_NAMES)
        if reason := work_a_restart_cuts():
            raise HTTPException(409, reason)
        try:
            waiting = restore.request(root, name)
        except restore.RestoreError as error:
            raise HTTPException(error.status, error.detail) from error
    # The shell restarts the service on this notice (the folder settings' own restart); without a shell the
    # user closes and opens the app. Starlette sends the complete response before the callback runs.
    protocol = getattr(request.app.state, "parent_protocol", None)
    if protocol is not None:
        tasks.add_task(protocol.notify, "restart_for_config", {"revision": uuid.uuid4().hex})
    return {"pending": waiting, "restart": "automatic" if protocol is not None else "manual"}


@router.delete("/outcome")
def dismiss_outcome():
    """The user has read what the last start did with the restore."""
    restore.clear_outcome(_root())
    return {"ok": True}
