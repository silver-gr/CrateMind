"""«Έλεγχος για νέα έκδοση» (Mac app only): which release is the latest. See services/update_check.py.

The Windows app updates itself through Velopack (native/src-tauri/src/updates.rs), and the web runner is
run from the code, so both answer 501 and make no request."""
from __future__ import annotations

import sys

from fastapi import APIRouter, HTTPException

from ..runtime_profile import RuntimeProfile, get_runtime_profile
from ..services import update_check

router = APIRouter(prefix="/updates", tags=["updates"])

MAC_ONLY = "Ο έλεγχος για νέα έκδοση γίνεται μόνο από την εφαρμογή του Mac."
FAILED = "Ο έλεγχος για νέα έκδοση δεν ολοκληρώθηκε. Δες αν έχεις σύνδεση στο internet και δοκίμασε ξανά."


def supported() -> bool:
    return get_runtime_profile() is RuntimeProfile.DESKTOP_CORE and sys.platform == "darwin"


@router.get("/latest")
def latest():
    """The latest stable release's version and page. One outbound GET; nothing is stored or downloaded."""
    if not supported():
        raise HTTPException(501, MAC_ONLY)
    try:
        return update_check.latest_release()
    except update_check.CheckFailed:
        raise HTTPException(502, FAILED) from None
