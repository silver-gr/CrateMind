"""Preview a local playlist and save its catalog matches in one transaction."""
from __future__ import annotations

import hashlib
import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..db import get_session
from ..models import DJSet, PlaylistTrack, SavedSearch, SetTrack, Track
from ..services import audit
from ..services.playlist_match import MAX_TEXT_BYTES, match_playlist
from ..services.sql_ids import ids_in

router = APIRouter(prefix="/playlist-import", tags=["sets", "searches"])


class Playlist(BaseModel):
    text: str = Field(max_length=MAX_TEXT_BYTES)


class CreatePlaylist(Playlist):
    target: Literal["set", "crate"]
    name: str = Field(max_length=255)
    token: str = Field(min_length=64, max_length=64)


def _preview(session: Session, text: str) -> dict:
    try:
        entries = match_playlist(session, text)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    ids = {e.track_id for e in entries if e.track_id is not None}
    tracks = {i: (path, fingerprint) for i, path, fingerprint in session.exec(
        select(Track.id, Track.absolute_path, Track.quick_hash).where(ids_in(Track.id, ids)))}
    # Recheck both the original selection and the matched recordings, including an id reused after removal.
    digest = hashlib.sha256(text.encode("utf-8"))
    rows = []
    for e in entries:
        path, fingerprint = tracks.get(e.track_id, (None, None))
        digest.update(json.dumps([e.track_id, e.status, path, fingerprint]).encode())
        rows.append({"line": e.line, "path": e.path, "track_id": e.track_id, "status": e.status,
                     "matched_path": path if e.status == "relative" else None})
    return {"token": digest.hexdigest(), "entries": rows}


@router.post("/preview")
def preview(req: Playlist, session: Session = Depends(get_session)):
    """Read the selected file's text, never an arbitrary path on the server."""
    return _preview(session, req.text)


@router.post("/create")
def create(req: CreatePlaylist, session: Session = Depends(get_session)):
    """Create only what the preview matched. Sets preserve repeats, crates have unique members."""
    name = req.name.strip()
    if not name:
        raise HTTPException(422, "Γράψε ένα όνομα για τη λίστα.")
    try:
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")
        plan = _preview(session, req.text)
        if req.token != plan["token"]:
            raise HTTPException(409, "Οι αντιστοιχίσεις άλλαξαν. Έλεγξε ξανά την προεπισκόπηση.")
        ids = [row["track_id"] for row in plan["entries"] if row["track_id"] is not None]
        if not ids:
            raise HTTPException(422, "Δεν βρέθηκε κανένα κομμάτι της λίστας στη συλλογή.")
        query = None
        if req.target == "set":
            dj_set = DJSet(title=name)
            session.add(dj_set)
            session.flush()
            item_id = dj_set.id
            session.add_all([SetTrack(set_id=item_id, position=i, track_id=t) for i, t in enumerate(ids)])
        else:
            ids = list(dict.fromkeys(ids))
            crate = SavedSearch(name=name, query="")
            session.add(crate)
            session.flush()
            item_id = crate.id
            query = crate.query = f"playlist:{item_id}"
            session.add_all([PlaylistTrack(search_id=item_id, track_id=t) for t in ids])
        audit.log(session, "playlist.import", req.target, item_id,
                  after={"name": name, "track_ids": ids}, commit=False)
        session.commit()
    except BaseException:
        session.rollback()
        raise
    return {"target": req.target, "id": item_id, "name": name, "count": len(ids), "query": query}
