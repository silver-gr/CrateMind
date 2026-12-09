"""Settings › «Συλλογή» › «Αντίγραφο μουσικής»: a one-way copy of the music onto another drive (desktop app only).

GET tells the destination, the folders a copy takes, a run under way and the last copy and «Επαλήθευση».
POST /destination asks the shell for the system's folder dialog (the page never names a path) and keeps the folder
once `services/music_mirror.check` allows it. POST /run starts «Αντιγραφή τώρα» (`{"kind": "copy"}`) or
«Επαλήθευση» (`{"kind": "verify"}`) on its own thread; POST /stop ends it after the file it is on. Nothing here
writes in a music folder or deletes in the destination (see the service). The web runner answers 501 on every route.
"""
from __future__ import annotations

from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from ..config import get_settings
from ..runtime_profile import RuntimeProfile, get_runtime_profile
from ..services import export_folder, music_mirror

router = APIRouter(prefix="/music-mirror", tags=["music-mirror"])


class RunRequest(BaseModel):
    kind: Literal["copy", "verify"]


def _desktop():
    settings = get_settings()
    if get_runtime_profile() is not RuntimeProfile.DESKTOP_CORE or not settings.dataset_root:
        raise HTTPException(501, music_mirror.DESKTOP_ONLY)
    return settings


def _run(fn, *args):
    try:
        return fn(*args)
    except music_mirror.MirrorError as error:
        raise HTTPException(error.status, error.detail) from error
    except (ValueError, OSError) as error:  # desktop-config.json that cannot be read or written, a folder that is gone
        raise HTTPException(422, export_folder.error_text(error)) from error


@router.get("")
def read_music_mirror():
    return music_mirror.describe(_desktop())


@router.post("/destination")
def choose_mirror_destination(request: Request):
    """«Φάκελος αντιγράφου…»: the shell's folder dialog, then the check. A cancelled dialog changes nothing."""
    settings = _desktop()
    protocol = getattr(request.app.state, "parent_protocol", None)
    if protocol is None:
        raise HTTPException(501, music_mirror.DESKTOP_ONLY)
    if music_mirror._running():
        raise HTTPException(409, music_mirror.RUNNING)
    try:
        picked = protocol.request("pick_export_dir", {})  # the shell's one-folder dialog (its title names exports)
    except (ValueError, TimeoutError) as error:
        raise HTTPException(503, export_folder.DIALOG_FAILED) from error
    value = picked.get("value")
    if picked.get("canceled") or not isinstance(value, str) or not value:
        return {"canceled": True, **music_mirror.describe(settings)}
    return {"canceled": False, **_run(music_mirror.choose, Path(value), settings)}


@router.post("/run")
def start_music_mirror(body: RunRequest):
    return _run(music_mirror.start, body.kind, _desktop())


@router.post("/stop")
def stop_music_mirror():
    settings = _desktop()
    music_mirror.stop()
    return music_mirror.describe(settings)
