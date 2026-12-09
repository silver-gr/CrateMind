"""«Λίστα αντικατάστασης» (services/replace_list.py): the suspect files in priority order, «Αγνόησε» and its undo,
and the list's export into the export folder. No audio file is opened, moved or written; no request leaves the
machine (the stores' search addresses are only handed to the page, which opens one on the owner's click)."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session

from ..db import get_session
from ..services import replace_list
from .export import _dest

router = APIRouter(prefix="/quality", tags=["quality"])


@router.get("/replace-list")
def get_replace_list(profile: Literal["dj", "therapy"] = "dj", session: Session = Depends(get_session)):
    return replace_list.build(session, profile)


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
