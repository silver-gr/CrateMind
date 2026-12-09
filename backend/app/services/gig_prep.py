"""«Προετοιμασία gig»: what a set's tracks need before a gig, read in one go (Set Builder › «Προετοιμασία gig…»).

Read-only. For every row of the set, in order: the track as the lists show it, whether its file is there and opens
(a 4 KB read; nothing is written, moved or renamed), the grid the decks are served with, the user's downbeat, the
stored structure, whether the analysis measured the track's own grid, and how many cues it has. The page decides
«Έτοιμο για mix» with the same function the inspector uses (`frontend/src/lib/measuredFacts.ts mixReadiness`), so
nothing here repeats that rule. The set's length and the warnings between neighbours come from the set analysis.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

from fastapi import HTTPException
from sqlmodel import Session, func, select

from ..models import DJSet, SetTrack, Track, TrackBeatgrid, TrackCue, TrackDJProfile, TrackDownbeat, TrackStructure
from . import beatgrid_detect, taste_profile
from .library_paths import PathResolutionError, resolve_source_path
from .sql_ids import ids_in

# What a file check can say. `ok`: there and readable. `missing`: the folder is there, the file is not. `away`: its
# music folder is not connected (an unplugged drive) or not set on this device. `disabled`: its music folder is
# switched off in Settings. `unreadable`: there, but it does not open or read.
FILE_STATES = ("ok", "missing", "away", "disabled", "unreadable")
READ_PROBE = 4096


def file_state(track: Track) -> tuple[str, Path | None]:
    """Whether the track's file is there and readable, and where. Opens it read-only and reads its first 4 KB."""
    try:
        path = resolve_source_path(track.absolute_path)
    except PathResolutionError as error:
        if error.state == "disabled":
            return "disabled", None
        if error.state in ("disconnected", "unmapped"):
            return "away", None
        return "missing", None
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_BINARY", 0))
    except FileNotFoundError:
        return "missing", None
    except IsADirectoryError:
        return "unreadable", None
    except OSError:
        return ("missing", None) if not path.exists() else ("unreadable", None)
    try:
        os.read(fd, READ_PROBE)
    except OSError:
        return "unreadable", None
    finally:
        os.close(fd)
    return "ok", path


def _grid(session: Session, track_id: int) -> dict | None:
    """The grid the decks are served with (`GET /tracks/{id}/beatgrid`), or None where that route answers 404."""
    from ..api.djay import get_track_beatgrid

    try:
        return get_track_beatgrid(track_id, session)
    except HTTPException as error:
        if error.status_code == 404:
            return None
        raise


def ordered_rows(session: Session, set_id: int) -> list[tuple[SetTrack, Track]]:
    links = session.exec(select(SetTrack).where(SetTrack.set_id == set_id).order_by(SetTrack.position)).all()
    tracks = {t.id: t for t in session.exec(select(Track).where(
        ids_in(Track.id, sorted({link.track_id for link in links})))).all()} if links else {}
    return [(link, tracks[link.track_id]) for link in links if link.track_id in tracks]


def gig_check(session: Session, set_id: int) -> dict:
    """The checklist's data for one set; 404 for an unknown set."""
    dj_set = session.get(DJSet, set_id)
    if dj_set is None:
        raise HTTPException(404, "set not found")
    rows = ordered_rows(session, set_id)
    ids = sorted({track.id for _, track in rows})
    from .canonical_library import overlay

    shown = {row["id"]: row for row in overlay([track.model_dump(mode="json") for _, track in rows], session)}
    cues: dict[int, int] = {}
    downbeats: dict[int, float] = {}
    structures: dict[int, TrackStructure] = {}
    measured: set[int] = set()
    profiles: dict[int, TrackDJProfile] = {}
    if ids:
        cues = dict(session.exec(select(TrackCue.track_id, func.count(TrackCue.id))
                                 .where(ids_in(TrackCue.track_id, ids)).group_by(TrackCue.track_id)).all())
        downbeats = dict(session.exec(select(TrackDownbeat.track_id, TrackDownbeat.downbeat_s)
                                      .where(ids_in(TrackDownbeat.track_id, ids))).all())
        structures = {row.track_id: row for row in session.exec(select(TrackStructure)
                                                                .where(ids_in(TrackStructure.track_id, ids))).all()}
        measured = set(session.exec(select(TrackBeatgrid.track_id).where(
            ids_in(TrackBeatgrid.track_id, ids), TrackBeatgrid.source == beatgrid_detect.SOURCE)).all())
        profiles = {p.track_id: p for p in session.exec(select(TrackDJProfile)
                                                        .where(ids_in(TrackDJProfile.track_id, ids))).all()}
    files: dict[int, str] = {}
    out = []
    for link, track in rows:
        if track.id not in files:
            files[track.id] = file_state(track)[0]
        structure = structures.get(track.id)
        profile = profiles.get(track.id)
        out.append({
            "position": link.position,
            "track": shown[track.id],
            "file": files[track.id],
            "measured": track.id in measured,
            "beatgrid": _grid(session, track.id),
            "downbeat_s": downbeats.get(track.id),
            "structure": ({"track_id": track.id, "version": structure.version, "quality": structure.quality,
                           **json.loads(structure.data)} if structure is not None and structure.data else None),
            "cues": int(cues.get(track.id, 0)),
            "profile": profile.model_dump(mode="json") if profile else None,
            # «Ρίσκο για το floor»: the one rule (the switch, else an old weirdness), as the set analysis reads it.
            "floor_risk": taste_profile.floor_risk(profile),
        })
    from ..api.sets import analysis

    report = analysis(set_id, session)
    return {"set_id": set_id, "title": dj_set.title, "rows": out,
            "total_duration": report["total_duration"], "transition_warnings": report["transition_warnings"]}
