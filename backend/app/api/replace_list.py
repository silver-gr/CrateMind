"""«Λίστα αντικατάστασης» (services/replace_list.py): the suspect files in priority order, «Αγνόησε» and its undo,
and the list's export into the export folder. No audio file is opened, moved or written; no request leaves the
machine (the stores' search addresses are only handed to the page, which opens one on the owner's click)."""
from __future__ import annotations

import threading
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlmodel import Session

from ..db import get_session
from ..services import replace_list
from .export import _dest

router = APIRouter(prefix="/quality", tags=["quality"])


# The list as rendered bytes, with what it was built under. The view asks for it on every visit and a build costs
# seconds on a few thousand suspect files (2.2 to 4.4 s on a copy of the owner's library, 2026-12-12: every row's
# shown name), during which every other request crawls. The answer is a function of the two database files, the
# profile and the clock (the priority counts days since the last play), so it is kept while the library stamp holds,
# per profile, for the clock's hour.
_LIST_LOCK = threading.Lock()
_list_body: tuple[tuple, bytes] | None = None


@router.get("/replace-list")
def get_replace_list(profile: Literal["dj", "therapy"] = "dj", session: Session = Depends(get_session)):
    global _list_body
    from ..services.canonical_library import catalog_session_matches
    from ..services.library_stamp import library_stamp

    # A session on another database (a test's own engine) is not what the stamp watches.
    stamp = library_stamp() if catalog_session_matches(session) else None
    if stamp is None:
        return replace_list.build(session, profile)
    key = (stamp, profile, datetime.now(UTC).strftime("%Y%m%d%H"))
    # One build at a time; the stamp is read before the build, so a write that lands during it files the bytes under
    # the older stamp and the next call builds again (as the blank track list, api/tracks.py).
    with _LIST_LOCK:
        if _list_body is None or _list_body[0] != key:
            _list_body = (key, JSONResponse(replace_list.build(session, profile)).body)
        body = _list_body[1]
    return Response(content=body, media_type="application/json")


@router.get("/previews")
def get_previews(profile: Literal["dj", "therapy"] = "dj", session: Session = Depends(get_session)):
    """«Πιθανά previews»: the present files that look like a cut of a longer track (services/preview_finder.py).
    Read-only; built on each call (tens of milliseconds on a few thousand tracks)."""
    from ..services import preview_finder

    return preview_finder.find(session, profile)


class IgnoreRequest(BaseModel):
    track_ids: list[int] = Field(min_length=1, max_length=20_000)
    ignored: bool = True


@router.post("/ignore")
def ignore(req: IgnoreRequest, session: Session = Depends(get_session)):
    """Keep suspect files off the list («Αγνόησε»), or put them back (its undo)."""
    changed = replace_list.set_ignored(session, req.track_ids, req.ignored)
    return {"changed": len(changed), "track_ids": changed}


class ExportListRequest(BaseModel):
    format: Literal["csv", "markdown"]
    group: Literal["artist", "folder"] = "artist"
    # The rows the page shows, in its order: the export writes what the owner sees.
    track_ids: list[int] = Field(min_length=1, max_length=20_000)
    profile: Literal["dj", "therapy"] = "dj"
    overwrite: bool = False


@router.post("/replace-list/export")
def export_replace_list(req: ExportListRequest, session: Session = Depends(get_session)):
    rows = replace_list.export_rows(session, req.track_ids, req.profile)
    if not rows:
        raise HTTPException(400, "Η λίστα δεν έχει αρχεία για export.")
    name = "cratemind-replace-list.csv" if req.format == "csv" else "cratemind-replace-list.md"
    dest = _dest(name, name)
    if dest.exists() and not req.overwrite:
        raise HTTPException(409, f"Υπάρχει ήδη το {name}.")
    text = replace_list.to_csv(rows) if req.format == "csv" else replace_list.to_markdown(rows, req.group)
    # utf-8-sig: a spreadsheet app opens the Greek right; Markdown stays plain UTF-8.
    dest.write_text(text, encoding="utf-8-sig" if req.format == "csv" else "utf-8", newline="")
    return {"path": str(dest), "count": len(rows)}
