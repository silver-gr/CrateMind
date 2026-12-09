"""Settings › «Σύστημα» › «Διαδρομές»: the export folder, where exports and set recordings land (desktop app only).

GET tells the folder in use. POST asks the shell for the system's folder dialog (the page never names a path) and
keeps the folder picked once `services/export_folder.check` allows it; DELETE goes back to the app's own folder.
The folder is read on every export, so neither needs a restart, and neither moves, copies or deletes a file: earlier
exports stay where they were written. Both are refused while a set recording runs. The web runner answers 501 on
every route here (its folder is its configured one, shown read-only in Settings).
"""
from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, HTTPException, Request

from ..config import get_settings
from ..runtime_profile import RuntimeProfile, get_runtime_profile
from ..services import export_folder

router = APIRouter(prefix="/export-folder", tags=["export"])


def _desktop():
    settings = get_settings()
    if get_runtime_profile() is not RuntimeProfile.DESKTOP_CORE or not settings.dataset_root:
        raise HTTPException(501, export_folder.DESKTOP_ONLY)
    return settings


def _run(fn, *args):
    try:
        return fn(*args)
    except export_folder.ExportFolderError as error:
        raise HTTPException(error.status, error.detail) from error
    except (ValueError, OSError) as error:  # desktop-config.json that cannot be read or written, a folder that is gone
        raise HTTPException(422, export_folder.error_text(error)) from error


@router.get("")
def read_export_folder():
    return export_folder.describe(_desktop())


@router.post("")
def choose_export_folder(request: Request):
    """«Αλλαγή φακέλου…»: the shell's folder dialog, then the check. A cancelled dialog changes nothing."""
    settings = _desktop()
    protocol = getattr(request.app.state, "parent_protocol", None)
    if protocol is None:
        raise HTTPException(501, export_folder.DESKTOP_ONLY)
    _run(export_folder.refuse_while_recording)  # before the dialog, so nobody picks a folder only to be refused
    try:
        picked = protocol.request("pick_export_dir", {})
    except (ValueError, TimeoutError) as error:
        raise HTTPException(503, export_folder.DIALOG_FAILED) from error
    value = picked.get("value")
    if picked.get("canceled") or not isinstance(value, str) or not value:
        return {"canceled": True, **export_folder.describe(settings)}
    return {"canceled": False, **_run(export_folder.choose, Path(value), settings)}


@router.delete("")
def reset_export_folder():
    """«Προεπιλεγμένος φάκελος»: exports go to the app's own folder again."""
    return _run(export_folder.reset, _desktop())
