"""Per-set transitions between adjacent tracks.

Writes only CrateMind's own set_transitions rows plus an audit row; audio,
tags, cues and DJ-app data are never touched. An adjacent pair without a saved
row is answered with the transparent «Αυτόματο» resolution.
"""
from __future__ import annotations

from datetime import UTC, datetime
from itertools import pairwise
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..db import get_session
from ..models import DJSet, SetTrack, SetTransition, Track, TrackDJProfile
from ..schemas import SetTransitionIn, SetTransitionOut
from ..services import audit, automix
from ..services.recommender import effective_bpm, effective_key
from ..services.set_reorder import summary
from ..services.set_transitions import (PairInput, ProfileHints, anchor_error, curve_points_error, resolve_auto,
                                        stored_preset)
from ..services.sql_ids import ids_in
from . import set_reorder as reorder_api
from .sets import _ordered_tracks

router = APIRouter(tags=["sets"])

_FIELDS = ("preset", "bars", "volume_curve", "eq_curve", "filter_curve", "loop_beats",
           "out_anchor_s", "in_anchor_s", "tempo_match", "curve_points")


def _set_or_404(session: Session, set_id: int) -> DJSet:
    dj_set = session.get(DJSet, set_id)
    if dj_set is None:
        raise HTTPException(404, "set not found")
    return dj_set


def _hints(prof: TrackDJProfile | None) -> ProfileHints | None:
    if prof is None:
        return None
    return ProfileHints(prof.can_cut_into, prof.can_cut_out_of)


def _resolve(session: Session, a: Track, b: Track, dj: bool = True):
    """The Auto resolution of a pair. ``dj`` is the request's library profile: the two tracks' «Μελωδία»
    reach the resolver only in the DJ profile (therapy rates it on ten steps, with another meaning)."""
    pa, pb = session.get(TrackDJProfile, a.id), session.get(TrackDJProfile, b.id)
    return resolve_auto(PairInput(effective_bpm(a), effective_bpm(b), effective_key(a), effective_key(b),
                                  _hints(pa), _hints(pb),
                                  from_melody=pa.melody if dj and pa else None,
                                  to_melody=pb.melody if dj and pb else None))


def _read_fields(row: SetTransition) -> dict:
    values = {name: getattr(row, name) for name in _FIELDS}
    # An older writer can change the preset without clearing this column.
    if row.preset != "custom":
        values["curve_points"] = None
    return values


def _out(session: Session, set_id: int, a: Track, b: Track, row: SetTransition | None, dj: bool = True) -> dict:
    """A saved row as stored, or the Auto resolution for an unsaved pair.

    A saved Auto row with an anchor plays the bars, curves, loop and tempo match saved with it (what Auto
    meant when the DJ placed it), and ``resolved_preset`` names them. Without an anchor, or with curves no
    preset has, the pair is resolved again on every read. The reasons are the pair's today, so a stored type
    they do not explain (the key or BPM changed since, or the rule did) is answered without any.
    """
    if row is None or row.preset == "auto":
        resolved = _resolve(session, a, b, dj)
        resolved_preset, reasons = resolved.preset, list(resolved.reasons)
        values = {"preset": "auto", "bars": resolved.bars, "volume_curve": resolved.volume_curve,
                  "eq_curve": resolved.eq_curve, "filter_curve": resolved.filter_curve,
                  "loop_beats": resolved.loop_beats, "tempo_match": resolved.tempo_match,
                  "out_anchor_s": row.out_anchor_s if row else None,
                  "in_anchor_s": row.in_anchor_s if row else None}
        if row is not None and _carries(row):
            name = stored_preset(row.volume_curve, row.eq_curve, row.filter_curve, row.loop_beats)
            if name is not None:
                # Fewer bars than today's are still today's choice: the planner fits a window to the intro.
                if (name, row.tempo_match) != (resolved.preset, resolved.tempo_match) or row.bars > resolved.bars:
                    reasons = []
                resolved_preset, values = name, _read_fields(row)
    else:
        resolved_preset, reasons = None, []
        values = _read_fields(row)
    if row is None:
        identity = {"id": None, "persisted": False, "updated_at": None}
    else:
        identity = {"id": row.id, "persisted": True, "updated_at": row.updated_at}
    return SetTransitionOut(set_id=set_id, from_track_id=a.id, to_track_id=b.id, resolved_preset=resolved_preset,
                            reasons=reasons, **values, **identity).model_dump(mode="json")


def _snapshot(row: SetTransition) -> dict:
    return {"set_id": row.set_id, "from_track_id": row.from_track_id, "to_track_id": row.to_track_id,
            **{name: getattr(row, name) for name in _FIELDS}}


def _row(session: Session, set_id: int, from_id: int, to_id: int) -> SetTransition | None:
    return session.exec(select(SetTransition).where(
        SetTransition.set_id == set_id, SetTransition.from_track_id == from_id,
        SetTransition.to_track_id == to_id)).first()


@router.get("/sets/{set_id}/transitions")
def list_transitions(set_id: int, profile: Literal["dj", "therapy"] = "dj", session: Session = Depends(get_session)):
    _set_or_404(session, set_id)
    ordered = [track for _link, track in _ordered_tracks(session, set_id)]
    saved = {(r.from_track_id, r.to_track_id): r for r in session.exec(
        select(SetTransition).where(SetTransition.set_id == set_id)).all()}
    return {"transitions": [_out(session, set_id, a, b, saved.get((a.id, b.id)), profile == "dj")
                            for a, b in pairwise(ordered)]}


def _carries(row: SetTransition) -> bool:
    """A saved row differs from the unsaved Auto: a hand preset, or an Auto with its anchors."""
    return row.preset != "auto" or row.out_anchor_s is not None or row.in_anchor_s is not None


@router.get("/sets/{set_id}/transitions/elsewhere")
def transitions_elsewhere(set_id: int, session: Session = Depends(get_session)):
    """For each neighbouring pair of this set, the newest tuned transition another set holds for the
    same ordered pair while the pair is neighbours there too. Read-only: «Χρήση» copies one through
    the ordinary save, so the two rows stay independent."""
    _set_or_404(session, set_id)
    pairs = list(dict.fromkeys(pairwise(track.id for _link, track in _ordered_tracks(session, set_id))))
    if not pairs:
        return {"pairs": []}
    rows = session.exec(
        select(SetTransition, DJSet).join(DJSet, DJSet.id == SetTransition.set_id)
        .where(SetTransition.set_id != set_id, SetTransition.from_track_id.in_({a for a, _b in pairs}))
        .order_by(SetTransition.updated_at.desc(), SetTransition.id.desc())).all()
    neighbours: dict[int, set[tuple[int, int]]] = {}
    best: dict[tuple[int, int], dict] = {}
    for row, source in rows:
        pair = (row.from_track_id, row.to_track_id)
        if pair in best or pair not in pairs or not _carries(row):
            continue
        if source.id not in neighbours:
            neighbours[source.id] = set(pairwise(session.exec(
                select(SetTrack.track_id).where(SetTrack.set_id == source.id).order_by(SetTrack.position)).all()))
        if pair in neighbours[source.id]:
            best[pair] = {"from_track_id": pair[0], "to_track_id": pair[1], "source_set_id": source.id,
                          "source_set_title": source.title, "updated_at": row.updated_at.isoformat(),
                          "transition": _read_fields(row)}
    return {"pairs": [best[pair] for pair in pairs if pair in best]}


@router.post("/sets/{set_id}/transitions")
def save_transition(set_id: int, req: SetTransitionIn, profile: Literal["dj", "therapy"] = "dj",
                    session: Session = Depends(get_session)):
    _set_or_404(session, set_id)
    members = {track.id: track for _link, track in _ordered_tracks(session, set_id)}
    a, b = members.get(req.from_track_id), members.get(req.to_track_id)
    if a is None or b is None:
        raise HTTPException(404, "track not in set")
    for name, value, track in (("out_anchor_s", req.out_anchor_s, a), ("in_anchor_s", req.in_anchor_s, b)):
        problem = anchor_error(value, track.duration)
        if problem:
            raise HTTPException(422, f"{name} {problem}")
    if problem := curve_points_error(req.curve_points, req.preset, req.out_anchor_s, req.in_anchor_s):
        raise HTTPException(422, problem)
    row = _row(session, set_id, a.id, b.id)
    before = _snapshot(row) if row is not None else None
    values = {name: getattr(req, name) for name in _FIELDS}
    values["curve_points"] = req.curve_points or None
    if row is None:
        row = SetTransition(set_id=set_id, from_track_id=a.id, to_track_id=b.id, **values)
    else:
        for name, value in values.items():
            setattr(row, name, value)
    row.updated_at = datetime.now(UTC)
    session.add(row)
    session.flush()
    audit.log(session, "set_transition_update", "set_transition", row.id, before, _snapshot(row), commit=False)
    session.commit()
    session.refresh(row)
    return _out(session, set_id, a, b, row, profile == "dj")


@router.delete("/sets/{set_id}/transitions/{from_track_id}/{to_track_id}")
def delete_transition(set_id: int, from_track_id: int, to_track_id: int,
                      session: Session = Depends(get_session)):
    _set_or_404(session, set_id)
    row = _row(session, set_id, from_track_id, to_track_id)
    if row is None:
        return {"removed": False}
    audit.log(session, "set_transition_delete", "set_transition", row.id, _snapshot(row), None, commit=False)
    session.delete(row)
    session.commit()
    return {"removed": True}


class AutomixRequest(BaseModel):
    track_ids: list[int] = Field(max_length=automix.AUTOMIX_MAX)
    sort: bool = False
    profile: Literal["dj", "therapy"] = "dj"


_NUMBERS = ("transitions", "key_known", "key_compatible", "jumps")


@router.post("/transitions/auto")
def auto_transitions(req: AutomixRequest, session: Session = Depends(get_session)):
    """«Αυτόματη μίξη»: the «Αυτόματο» transition of each neighbouring pair of a track list (no set), optionally
    re-ordered for flow (`services/automix.py`). Read-only: the list, its crate and every set stay as they are."""
    dj = req.profile == "dj"
    ids = list(dict.fromkeys(req.track_ids))
    found = {t.id: t for t in session.exec(select(Track).where(ids_in(Track.id, ids))).all()}
    tracks = [found[i] for i in ids if i in found and not found[i].missing]
    usable = {t.id for t in tracks}
    skipped = [i for i in ids if i not in usable]
    if len(tracks) < 2:
        raise HTTPException(422, "Χρειάζονται τουλάχιστον δύο κομμάτια με αρχείο.")
    order = list(range(len(tracks)))
    sorted_ = False
    refused: str | None = None
    before = after = None
    if req.sort:
        if len(tracks) > reorder_api.MAX_REORDER_ROWS:
            refused = "too_many"
        else:
            with reorder_api._BUILD_LOCK:
                problem, facts = reorder_api.build(session, tracks, dj)
            bpms = [effective_bpm(t) for t in tracks]
            # The search reads nothing: let the read transaction go before the CPU work, as order_proposal does.
            session.close()
            with reorder_api._SEARCH_LOCK:
                order, sorted_ = automix.flow_order(problem, bpms)
            given = list(range(len(tracks)))
            first, last = summary(given, problem, facts), summary(order, problem, facts)
            before = {k: first[k] for k in _NUMBERS}
            after = {k: last[k] for k in _NUMBERS}
            if not sorted_:
                refused = "no_gain"
    ordered = [tracks[i] for i in order]
    transitions = [_out(session, 0, a, b, None, dj) for a, b in pairwise(ordered)]
    return {"track_ids": [t.id for t in ordered], "skipped": skipped, "sorted": sorted_, "sort_refused": refused,
            "before": before, "after": after, "transitions": transitions}
