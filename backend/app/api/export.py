"""Safe export endpoints. Output only goes into the configured output folder;
source libraries are never written to."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from ..config import get_settings
from ..db import get_session
from ..models import DJSet, SavedSearch, SetTrack, Track, TrackDJProfile
from ..schemas import ExportRequest, RekordboxExportRequest
from ..services import (backup, export_folder, export_names, exporter_csv, exporter_m3u, exporter_markdown,
                        exporter_rekordbox)

router = APIRouter(prefix="/export", tags=["export"])


def _resolve_tracks(session: Session, req: ExportRequest) -> list[Track]:
    if req.set_id is not None:
        links = session.exec(
            select(SetTrack).where(SetTrack.set_id == req.set_id).order_by(SetTrack.position)
        ).all()
        tracks = [session.get(Track, link.track_id) for link in links]
        return [t for t in tracks if t is not None]
    if req.track_ids:
        tracks = [session.get(Track, tid) for tid in req.track_ids]
        return [t for t in tracks if t is not None]
    if req.all_tracks:
        return session.exec(
            select(Track).where(Track.missing.is_(False)).order_by(Track.artist, Track.title)
        ).all()
    return []


def _named(session: Session, req: ExportRequest) -> tuple[list[Track], export_names.Names]:
    """The request's tracks and the names to write for them: {} while «Καθαρά ονόματα» is off (the stored names),
    the shown names while it is on, when «all tracks» are also ordered by them."""
    tracks = _resolve_tracks(session, req)
    names = export_names.shown(session, tracks)
    if names and req.set_id is None and not req.track_ids:
        tracks = export_names.by_name(tracks, names)
    return tracks, names


def _dest(filename: str, default: str):
    from pathlib import Path
    name = filename or default
    if name in {".", ".."} or Path(name).name != name or any(c in name for c in ("/", "\\", ":", "\x00")):
        raise HTTPException(422, "Το όνομα export πρέπει να είναι απλό όνομα αρχείου.")
    # The folder set in Settings › «Διαδρομές», read now (services/export_folder.py): outside every music folder.
    try:
        out_dir = export_folder.for_writing(get_settings())
    except export_folder.ExportFolderError as error:
        raise HTTPException(error.status, error.detail) from error
    destination = out_dir / name
    if destination.is_symlink() or destination.resolve().parent != out_dir:
        raise HTTPException(422, "Μη ασφαλής προορισμός export.")
    return destination


@router.post("/m3u")
def export_m3u(req: ExportRequest, session: Session = Depends(get_session)):
    tracks, names = _named(session, req)
    if not tracks:
        raise HTTPException(400, "no tracks to export")
    # A set exports to its own file (as Markdown does), so exporting one set never refuses or replaces another's.
    dest = _dest(req.filename or "", f"set-{req.set_id}.m3u8" if req.set_id is not None else "cratemind.m3u8")
    try:
        path = exporter_m3u.export_m3u(tracks, dest, req.overwrite, names)
    except exporter_m3u.UnavailableSourcesError as exc:
        from fastapi.responses import JSONResponse

        return JSONResponse(status_code=409, content={
            "detail": str(exc), "code": "unavailable_sources", "failures": exc.failures,
        })
    except FileExistsError as exc:
        raise HTTPException(409, str(exc))
    return {"path": str(path), "count": len(tracks)}


@router.post("/csv")
def export_csv(req: ExportRequest, session: Session = Depends(get_session)):
    tracks, names = _named(session, req)
    if not tracks:
        raise HTTPException(400, "no tracks to export")
    dest = _dest(req.filename or "", f"set-{req.set_id}.csv" if req.set_id is not None else "cratemind.csv")
    try:
        path = exporter_csv.export_csv(session, tracks, dest, req.overwrite, names)
    except FileExistsError as exc:
        raise HTTPException(409, str(exc))
    return {"path": str(path), "count": len(tracks)}


@router.post("/markdown")
def export_markdown(req: ExportRequest, session: Session = Depends(get_session)):
    if req.set_id is None:
        raise HTTPException(400, "markdown export requires set_id")
    dj_set = session.get(DJSet, req.set_id)
    if dj_set is None:
        raise HTTPException(404, "set not found")
    tracks, names = _named(session, req)
    dest = _dest(req.filename or "", f"set-{req.set_id}.md")
    # Roles and energy bands are the DJ profile's words: a therapy library's report names neither.
    dj = {t.id: session.get(TrackDJProfile, t.id) for t in tracks} if req.profile == "dj" else None
    try:
        path = exporter_markdown.export_markdown(dj_set, tracks, dest, req.overwrite, names, dj)
    except FileExistsError as exc:
        raise HTTPException(409, str(exc))
    return {"path": str(path), "count": len(tracks)}


@router.post("/json-backup")
def export_json_backup(req: ExportRequest, session: Session = Depends(get_session)):
    dest = _dest(req.filename or "", "cratemind-backup.json")
    path = backup.export_json(session, dest, overwrite=True)
    return {"path": str(path)}


@router.post("/rekordbox")
def export_rekordbox(req: RekordboxExportRequest, session: Session = Depends(get_session)):
    """One cratemind-rekordbox.xml in the export folder: a playlist per set (all of them with `all_sets`), per crate and for
    the selection, under a «CrateMind» folder. A track whose file is not found is still written (Rekordbox marks it
    missing) and counted in `missing`."""
    from importlib.metadata import PackageNotFoundError, version

    from ..services import search
    from ..services.library_paths import resolve_source_path

    playlists: list[tuple[str, list[Track]]] = []
    set_ids = list(req.set_ids)
    if req.all_sets:
        set_ids += [s.id for s in session.exec(select(DJSet).order_by(DJSet.id)).all() if s.id not in set_ids]
    for set_id in set_ids:
        dj_set = session.get(DJSet, set_id)
        if dj_set is None:
            raise HTTPException(404, "Δεν βρέθηκε το set.")
        playlists.append((dj_set.title, _resolve_tracks(session, ExportRequest(set_id=set_id))))
    for crate_id in req.crate_ids:
        crate = session.get(SavedSearch, crate_id)
        if crate is None:
            raise HTTPException(404, "Δεν βρέθηκε το crate.")
        playlists.append((crate.name, search.search(session, crate.query, limit=0)))
    if req.track_ids:
        playlists.append(((req.selection_name or "").strip() or "Επιλογή",
                          _resolve_tracks(session, ExportRequest(track_ids=req.track_ids))))
    if not any(tracks for _, tracks in playlists):
        raise HTTPException(400, "Δεν υπάρχουν κομμάτια για εξαγωγή.")
    names = export_names.shown(session, [t for _, tracks in playlists for t in tracks])
    try:
        app_version = version("cratemind-backend")
    except PackageNotFoundError:
        app_version = ""
    data, report = exporter_rekordbox.build(session, playlists, names, req.pads, dj=req.profile == "dj",
                                            resolve=resolve_source_path, version=app_version)
    dest = _dest(req.filename or "", exporter_rekordbox.FILE_NAME)
    try:
        path = exporter_rekordbox.write(data, dest, req.overwrite)
    except FileExistsError as exc:
        raise HTTPException(409, str(exc))
    return {"path": str(path), "count": report.tracks, "playlists": report.playlists, "grids": report.grids,
            "cues": report.cues, "hot_cues": report.hot_cues, "missing": len(report.missing)}
