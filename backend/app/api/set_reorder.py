"""«Βελτίωση σειράς»: a proposed better order for a set (read-only), and saving it as a NEW set.

The proposal never changes the set; the save copies the set's rows (with their notes) in the proposed order into a
new set «<title> (νέα σειρά)». The original set, its rows and its saved transitions are never touched.
"""
from __future__ import annotations

import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlmodel import Session, select

from ..db import get_session
from ..models import DJSet, SetTrack, Track, TrackDJProfile, TrackPairNote
from ..services import audit, recommender
from ..services.recommender import effective_bpm, effective_key, fold_bpm, key_fit
from ..services.set_reorder import (
    JUMP_SHARE, Options, PairFacts, Problem, improve, summary, tempo_shape, transitions,
)
from ..services.musical_key import to_camelot
from ..services.sql_ids import ids_in
from ..services.taste_profile import band_of
from .sets import _ordered_tracks

router = APIRouter(tags=["sets"])

NEW_ORDER_SUFFIX = " (νέα σειρά)"


def _step(a: float | None, b: float | None) -> float | None:
    if not a or not b or a <= 0 or b <= 0:
        return None
    return (fold_bpm(b, a) - a) / a


def build(session: Session, tracks: list[Track], dj: bool = True) -> tuple[Problem, PairFacts]:
    """The search's numbers for a set's rows, in their order: each ordered pair scored as the recommender scores
    the second track right after the first (no status prior, no recent plays, no direction), plus the newest
    pair note's points."""
    n = len(tracks)
    profiles = [session.get(TrackDJProfile, t.id) for t in tracks]
    styles = [recommender.style_of(session, t) for t in tracks]
    contexts = [recommender.build_context(session, t, recent_days=None, dj=dj) for t in tracks]
    keys = [effective_key(t) for t in tracks]
    bpms = [effective_bpm(t) for t in tracks]
    newest: dict[tuple[int, int], TrackPairNote] = {}
    ids = sorted({t.id for t in tracks})
    if ids:
        for note in session.exec(select(TrackPairNote).where(
                ids_in(TrackPairNote.from_track_id, ids), ids_in(TrackPairNote.to_track_id, ids),
        ).order_by(TrackPairNote.id)).all():
            newest[(note.from_track_id, note.to_track_id)] = note
    pair = [[0.0] * n for _ in range(n)]
    jump = [[False] * n for _ in range(n)]
    compatible: list[list[bool | None]] = [[None] * n for _ in range(n)]
    match: list[list[int | None]] = [[None] * n for _ in range(n)]
    step: list[list[float | None]] = [[None] * n for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            value, _, fit, _ = recommender._score(tracks[j], profiles[j], contexts[i], styles[j])
            status = profiles[j].personal_status if profiles[j] else "unknown"
            value -= recommender.STATUS_PRIOR.get(status, 0)
            note = newest.get((tracks[i].id, tracks[j].id))
            if note is not None:
                value += recommender._note_delta(note)
            pair[i][j] = value
            match[i][j] = fit
            points, reason = key_fit(keys[i], keys[j])
            compatible[i][j] = None if reason is None else points > 0
            s = _step(bpms[i], bpms[j])
            step[i][j] = None if s is None else round(100 * s, 1)
            jump[i][j] = s is not None and abs(s) > JUMP_SHARE
    bands = [band_of("energy", p.energy if p else None) if dj else None for p in profiles]
    problem = Problem(pair=pair, jump=jump, bands=bands, shape=tempo_shape(bpms))
    return problem, PairFacts(compatible=compatible, match=match, step=step)


def _rows(session: Session, links: list[tuple[SetTrack, Track]]) -> list[dict]:
    from ..services.canonical_library import overlay
    shown = {row["id"]: row for row in overlay([tr.model_dump(mode="json") for _, tr in links], session)}
    out = []
    for index, (link, tr) in enumerate(links):
        prof = session.get(TrackDJProfile, tr.id)
        out.append({
            "row": index, "position": link.position, "track_id": tr.id,
            "artist": shown[tr.id]["artist"], "title": shown[tr.id]["title"],
            "bpm": effective_bpm(tr), "key": to_camelot(effective_key(tr)),
            "energy": prof.energy if prof else None,
        })
    return out


@router.get("/sets/{set_id}/order-proposal")
def order_proposal(set_id: int, keep_ends: bool = True, max_shift: int | None = Query(8, ge=1, le=1000),
                   pinned: list[int] = Query(default=[]), profile: Literal["dj", "therapy"] = "dj",
                   session: Session = Depends(get_session)):
    """A better order for the set's rows (read-only). `pinned` names rows by their set position; `max_shift` is
    how many places a row may move (8 by default; as many as the set has rows or more means free)."""
    if session.get(DJSet, set_id) is None:
        raise HTTPException(404, "set not found")
    started = time.perf_counter()
    links = _ordered_tracks(session, set_id)
    tracks = [tr for _, tr in links]
    problem, facts = build(session, tracks, dj=profile == "dj")
    by_position = {link.position: index for index, (link, _) in enumerate(links)}
    options = Options(keep_ends=keep_ends, pinned=frozenset(by_position[p] for p in pinned if p in by_position),
                      max_shift=None if max_shift is not None and max_shift >= len(links) else max_shift)
    order = improve(problem, options)
    original = list(range(len(links)))
    return {
        "set_id": set_id,
        "rows": _rows(session, links),
        "order": order,
        "before": summary(original, problem, facts),
        "after": summary(order, problem, facts),
        "transitions_before": transitions(original, problem, facts),
        "transitions_after": transitions(order, problem, facts),
        "pinned": sorted(links[i][0].position for i in options.pinned),
        "elapsed_ms": round(1000 * (time.perf_counter() - started)),
    }


class OrderSave(BaseModel):
    # The set's positions in the new order, and the track ids at them (the set must not have changed).
    ordered_positions: list[int]
    ordered_track_ids: list[int]


@router.post("/sets/{set_id}/order-proposal/save")
def save_order(set_id: int, req: OrderSave, session: Session = Depends(get_session)):
    """Saves an order of the set's rows as a NEW set «<title> (νέα σειρά)», with each row's note. The original
    set is never changed."""
    source = session.get(DJSet, set_id)
    if source is None:
        raise HTTPException(404, "set not found")
    links = {link.position: link for link in session.exec(select(SetTrack).where(SetTrack.set_id == set_id)).all()}
    positions = req.ordered_positions
    if (len(positions) != len(links) or set(positions) != set(links) or len(set(positions)) != len(positions)
            or [links[p].track_id for p in positions] != req.ordered_track_ids):
        raise HTTPException(409, "Το set άλλαξε. Φόρτωσέ το ξανά πριν αποθηκεύσεις τη νέα σειρά.")
    copy = DJSet(title=f"{source.title}{NEW_ORDER_SUFFIX}", date=source.date, target_duration=source.target_duration,
                 target_bpm_arc=source.target_bpm_arc, target_energy_arc=source.target_energy_arc, notes=source.notes)
    session.add(copy)
    session.flush()
    for index, position in enumerate(positions):
        link = links[position]
        session.add(SetTrack(set_id=copy.id, position=index, track_id=link.track_id, note=link.note))
    audit.log(session, "set.reorder_copy", "set", copy.id, before={"set_id": set_id},
              after={"set_id": copy.id, "track_count": len(positions)}, commit=False)
    session.commit()
    session.refresh(copy)
    return copy.model_dump(mode="json")
