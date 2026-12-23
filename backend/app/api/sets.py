"""Set builder: CRUD, ordered tracks, analysis panel, next-track recommender,
and track-pair transition notes."""
from __future__ import annotations

import json
from datetime import UTC, datetime
from collections import Counter, defaultdict, deque

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import Session, func, select
from sqlalchemy import delete, update

from ..db import get_session
from ..models import (
    DJSet,
    PlayEvent,
    SetTrack,
    SetTransition,
    Track,
    TrackDJProfile,
    TrackPairNote,
    TrackStructure,
)
from ..schemas import (
    PairNoteCreate,
    PlayLog,
    RecommendQuery,
    ScoreTracksQuery,
    SetCreate,
    SetReorder,
    SetTrackAdd,
)
from ..services import audit, recommender, taste_profile
from ..services.recommender import effective_bpm, effective_key
from ..services.set_story import StoryRow, read_story
from ..services.sql_ids import ids_in

router = APIRouter(tags=["sets"])


def _ordered_tracks(session: Session, set_id: int) -> list[tuple[SetTrack, Track]]:
    links = session.exec(
        select(SetTrack).where(SetTrack.set_id == set_id).order_by(SetTrack.position)
    ).all()
    out = []
    for link in links:
        tr = session.get(Track, link.track_id)
        if tr is not None:
            out.append((link, tr))
    return out


@router.get("/sets")
def list_sets(session: Session = Depends(get_session)):
    return [s.model_dump(mode="json") for s in session.exec(
        select(DJSet).order_by(DJSet.id.desc())).all()]


@router.post("/sets")
def create_set(req: SetCreate, session: Session = Depends(get_session)):
    dj_set = DJSet(**req.model_dump())
    session.add(dj_set)
    session.commit()
    session.refresh(dj_set)
    return dj_set.model_dump(mode="json")


@router.delete("/sets/{set_id}")
def delete_set(set_id: int, session: Session = Depends(get_session)):
    """Remove a set with its track rows and saved transitions. Tracks, taste data,
    pair notes and play history stay; plays logged from the set lose only the link."""
    try:
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")
        dj_set = session.get(DJSet, set_id)
        if dj_set is None:
            raise HTTPException(404, "set not found")
        links = session.exec(select(SetTrack).where(SetTrack.set_id == set_id).order_by(SetTrack.position)).all()
        track_ids = [link.track_id for link in links]
        transitions = session.exec(select(SetTransition).where(SetTransition.set_id == set_id)).all()
        # Everything a mistaken delete would need to rebuild the set: rows with their notes, hand-tuned transitions.
        before = {**dj_set.model_dump(mode="json"), "track_ids": track_ids,
                  "set_tracks": [link.model_dump(mode="json") for link in links],
                  "set_transitions": [row.model_dump(mode="json") for row in transitions]}
        session.execute(delete(SetTransition).where(SetTransition.set_id == set_id))
        session.execute(delete(SetTrack).where(SetTrack.set_id == set_id))
        session.execute(update(PlayEvent).where(PlayEvent.set_id == set_id).values(set_id=None))
        session.delete(dj_set)
        audit.log(session, "set.delete", "set", set_id, before=before, commit=False)
        session.commit()
    except BaseException:
        session.rollback()
        raise
    return {"deleted": True, "set_id": set_id, "track_count": len(track_ids)}


@router.get("/sets/summary")
def sets_summary(session: Session = Depends(get_session)):
    """«Διαχείριση sets»: every set with its track count and total length, newest first. Reads only."""
    rows = session.exec(
        select(DJSet, func.count(Track.id), func.coalesce(func.sum(Track.duration), 0.0))
        .join(SetTrack, SetTrack.set_id == DJSet.id, isouter=True)
        .join(Track, Track.id == SetTrack.track_id, isouter=True)
        .group_by(DJSet.id)
        .order_by(DJSet.id.desc())
    ).all()
    return [{**dj_set.model_dump(mode="json"), "track_count": count, "duration_seconds": float(seconds)}
            for dj_set, count, seconds in rows]


class SetRename(BaseModel):
    title: str


@router.post("/sets/{set_id}")
def rename_set(set_id: int, req: SetRename, session: Session = Depends(get_session)):
    """Change a set's title; nothing else about the set changes."""
    title = req.title.strip()
    if not title:
        raise HTTPException(400, "Το όνομα του set δεν μπορεί να είναι κενό")
    dj_set = session.get(DJSet, set_id)
    if dj_set is None:
        raise HTTPException(404, "set not found")
    before = dj_set.title
    dj_set.title = title
    session.add(dj_set)
    audit.log(session, "set.rename", "set", set_id, before={"title": before}, after={"title": title}, commit=False)
    session.commit()
    session.refresh(dj_set)
    return dj_set.model_dump(mode="json")


@router.get("/sets/{set_id}")
def get_set(set_id: int, session: Session = Depends(get_session)):
    dj_set = session.get(DJSet, set_id)
    if dj_set is None:
        raise HTTPException(404, "set not found")
    tracks = []
    for link, tr in _ordered_tracks(session, set_id):
        prof = session.get(TrackDJProfile, tr.id)
        tracks.append({
            "position": link.position,
            "note": link.note,
            "track": tr.model_dump(mode="json"),
            "profile": prof.model_dump(mode="json") if prof else None,
        })
    from ..services.canonical_library import overlay
    overlay([row["track"] for row in tracks], session)
    return {"set": dj_set.model_dump(mode="json"), "tracks": tracks}


@router.post("/sets/{set_id}/tracks")
def add_track(set_id: int, req: SetTrackAdd, session: Session = Depends(get_session)):
    if session.get(DJSet, set_id) is None:
        raise HTTPException(404, "set not found")
    if session.get(Track, req.track_id) is None:
        raise HTTPException(404, "track not found")
    if req.position is not None:
        position = req.position
    else:  # one query, not the whole set: a selection is added one track at a time
        last = session.exec(select(func.max(SetTrack.position)).where(SetTrack.set_id == set_id)).one()
        position = 0 if last is None else last + 1
    if req.position is not None and session.get(SetTrack, (set_id, position)) is not None:
        raise HTTPException(409, "Η θέση αυτή του set είναι ήδη πιασμένη. Φόρτωσέ το ξανά.")
    session.add(SetTrack(set_id=set_id, position=position, track_id=req.track_id, note=req.note))
    session.commit()
    return {"set_id": set_id, "position": position, "track_id": req.track_id}


@router.patch("/sets/{set_id}/tracks/reorder")
def reorder(set_id: int, req: SetReorder, session: Session = Depends(get_session)):
    try:
        # Reserve the writer before reading membership. Both position passes
        # commit together; a failed/stale reorder cannot leave temporary ranks.
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")
        if session.get(DJSet, set_id) is None:
            raise HTTPException(404, "set not found")
        links = session.exec(select(SetTrack).where(SetTrack.set_id == set_id).order_by(SetTrack.position)).all()
        if Counter(req.ordered_track_ids) != Counter(link.track_id for link in links):
            raise HTTPException(409, "Το set άλλαξε. Φόρτωσέ το ξανά πριν αλλάξεις τη σειρά.")
        if req.ordered_positions is not None:
            positions = req.ordered_positions
            by_position = {link.position: link for link in links}
            if len(positions) != len(links) or len(set(positions)) != len(positions) or set(positions) != set(by_position):
                raise HTTPException(409, "Οι θέσεις του set άλλαξαν. Φόρτωσέ το ξανά.")
            ordered = [by_position[position] for position in positions]
            if [link.track_id for link in ordered] != req.ordered_track_ids:
                raise HTTPException(409, "Η σειρά δεν αντιστοιχεί στο τρέχον set. Φόρτωσέ το ξανά.")
        else:
            # Older clients identify tracks only. Preserve each repeated
            # occurrence and its note in its previous relative order.
            by_track = defaultdict(deque)
            for link in links:
                by_track[link.track_id].append(link)
            ordered = [by_track[track_id].popleft() for track_id in req.ordered_track_ids]
        if links:
            old_positions = [link.position for link in ordered]
            offset = max(max(old_positions), len(links) - 1) - min(old_positions) + 1
            session.execute(update(SetTrack).where(SetTrack.set_id == set_id)
                            .values(position=SetTrack.position + offset), execution_options={"synchronize_session": False})
            for position, old_position in enumerate(old_positions):
                result = session.execute(update(SetTrack).where(SetTrack.set_id == set_id,
                    SetTrack.position == old_position + offset).values(position=position),
                    execution_options={"synchronize_session": False})
                if result.rowcount != 1:
                    raise RuntimeError("Set occurrence changed during reorder")
        session.commit()
    except BaseException:
        session.rollback()
        raise
    return {"set_id": set_id, "order": req.ordered_track_ids}


@router.delete("/sets/{set_id}/tracks/{track_id}")
def remove_track(set_id: int, track_id: int, session: Session = Depends(get_session),
                 position: int | None = None):
    try:
        # Match reorder's writer reservation so membership cannot change
        # between selecting the clicked occurrence and deleting it.
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")
        if session.get(DJSet, set_id) is None:
            raise HTTPException(404, "set not found")
        if position is not None:
            link = session.get(SetTrack, (set_id, position))
            if link is None or link.track_id != track_id:
                raise HTTPException(409, "Η θέση του κομματιού άλλαξε. Φόρτωσε ξανά το set.")
        else:
            # Older clients identify only a track: remove its first occurrence.
            link = session.exec(select(SetTrack).where(
                SetTrack.set_id == set_id, SetTrack.track_id == track_id
            ).order_by(SetTrack.position).limit(1)).first()
            if link is None:
                raise HTTPException(404, "track not in set")
        session.delete(link)
        session.commit()
    except BaseException:
        session.rollback()
        raise
    return {"removed": True}


@router.get("/sets/{set_id}/analysis")
def analysis(set_id: int, session: Session = Depends(get_session)):
    if session.get(DJSet, set_id) is None:
        raise HTTPException(404, "set not found")
    rows = _ordered_tracks(session, set_id)
    from ..services.canonical_library import overlay
    display = {row["id"]: row for row in overlay([tr.model_dump(mode="json") for _, tr in rows], session)}
    # `valence_curve` is the therapy profile's second line (it has no darkness rating); the DJ page ignores it.
    bpm_curve, energy_curve, darkness_curve, valence_curve = [], [], [], []
    artists: dict[str, int] = {}
    risky, not_approved, transition_warnings = [], [], []
    total_duration = 0.0
    prev = None
    # Where the style moves more than one rung of the style ladder: energy is rated inside a track's own style,
    # so the page breaks the energy line there. A row with no known style neither breaks nor resets the comparison.
    style_breaks: list[int] = []
    last_rung = None
    # The newest note (highest id) per ordered pair inside the set, the recommender's rule: a rating of 1 or 2 on
    # it is a noted clash (`recommender._note_delta` subtracts from 2 down). A note the other way round says nothing
    # about this order.
    in_set = sorted({tr.id for _, tr in rows})
    newest_rating: dict[tuple[int, int], int | None] = {}
    if in_set:
        for note in session.exec(select(TrackPairNote).where(
                ids_in(TrackPairNote.from_track_id, in_set), ids_in(TrackPairNote.to_track_id, in_set),
        ).order_by(TrackPairNote.id)).all():
            newest_rating[(note.from_track_id, note.to_track_id)] = note.rating

    for index, (link, tr) in enumerate(rows):
        prof = session.get(TrackDJProfile, tr.id)
        rung = recommender.STYLE_RUNG.get(recommender.style_of(session, tr))
        if rung is not None:
            if last_rung is not None and abs(rung - last_rung) > 1:
                style_breaks.append(index)
            last_rung = rung
        total_duration += tr.duration or 0
        bpm_curve.append(effective_bpm(tr))
        energy_curve.append(prof.energy if prof else None)
        darkness_curve.append(prof.darkness if prof else None)
        valence_curve.append(prof.valence if prof else None)
        shown = display[tr.id]
        shown_artist, shown_title = shown["artist"], shown["title"]
        if shown_artist:
            artists[shown_artist] = artists.get(shown_artist, 0) + 1
        status = prof.personal_status if prof else "unknown"
        # Why a track is on the risk list: its status, else the floor-risk rule (the switch, or an old
        # «Ιδιορρυθμία» while the switch was never set). The page writes the Greek (lib/setChecks.ts).
        reason = status if status in ("retired", "avoid") else ("floor" if taste_profile.floor_risk(prof) else None)
        if reason:
            risky.append({"position": link.position, "track_id": tr.id,
                          "label": f"{shown_artist} - {shown_title}", "reason": reason})
        if status not in ("approved", "weapon"):
            not_approved.append({"position": link.position, "track_id": tr.id,
                                 "label": f"{shown_artist} - {shown_title}"})
        if prev is not None:
            plink, ptr, pprof = prev
            # The previous row's own position: positions can have gaps, so never `link.position - 1`.
            between = {"from_position": plink.position, "to_position": link.position}
            pbpm, cbpm = effective_bpm(ptr), effective_bpm(tr)
            if pbpm and cbpm and abs(pbpm - cbpm) > 8:
                transition_warnings.append({
                    **between, "kind": "bpm_jump", "from_bpm": pbpm, "to_bpm": cbpm,
                    "message": f"BPM jump {pbpm:g}->{cbpm:g}",
                })
            if display[ptr.id]["artist"] and shown_artist and display[ptr.id]["artist"] == shown_artist:
                transition_warnings.append({
                    **between, "kind": "same_artist", "artist": shown_artist,
                    "message": f"same artist back-to-back: {shown_artist}",
                })
            # A note about order only: the value says a track has a voice, not where it sings.
            if pprof and prof and pprof.vocal_density == "vocal" and prof.vocal_density == "vocal":
                transition_warnings.append({**between, "kind": "two_vocals", "message": "two vocal tracks in a row"})
            # Display only: the recommender already takes points from such a pair.
            rating = newest_rating.get((ptr.id, tr.id))
            if rating is not None and rating <= 2:
                transition_warnings.append({
                    **between, "kind": "noted_clash", "rating": rating, "message": f"noted clash {rating}/5",
                })
        prev = (link, tr, prof)

    repeated = {a: c for a, c in artists.items() if c > 1}
    return {
        "track_count": len(rows),
        "total_duration": total_duration,
        "bpm_curve": bpm_curve,
        "energy_curve": energy_curve,
        "darkness_curve": darkness_curve,
        "valence_curve": valence_curve,
        "repeated_artists": repeated,
        "risky_tracks": risky,
        "not_approved": not_approved,
        "transition_warnings": transition_warnings,
        "style_breaks": style_breaks,
    }


@router.get("/sets/{set_id}/story")
def story(set_id: int, session: Session = Depends(get_session)):
    """«Η αφήγηση του set»: the reader's chapters for the set as it stands (read-only, nothing stored)."""
    if session.get(DJSet, set_id) is None:
        raise HTTPException(404, "set not found")
    from ..services.canonical_library import overlay
    pairs = _ordered_tracks(session, set_id)
    display = {row["id"]: row for row in overlay([tr.model_dump(mode="json") for _, tr in pairs], session)}
    bass: dict[int, float] = {}
    for row in session.exec(select(TrackStructure).where(
            ids_in(TrackStructure.track_id, [tr.id for _, tr in pairs]), TrackStructure.data.is_not(None))).all():
        sections = json.loads(row.data).get("sections")
        beats = sum(s.get("beats", 0) for s in sections or ())
        if beats:
            bass[row.track_id] = sum(s["beats"] for s in sections if s.get("bass")) / beats
    rows = [StoryRow(bpm=effective_bpm(tr), duration=tr.duration, lufs=tr.loudness_lufs, bass_share=bass.get(tr.id),
                     key=recommender.to_camelot(effective_key(tr)), style=recommender.style_of(session, tr),
                     artist=display[tr.id]["artist"]) for _, tr in pairs]
    return {"reading": read_story(rows)}


@router.post("/sets/{set_id}/recommend-next")
def recommend_next(set_id: int, req: RecommendQuery, session: Session = Depends(get_session)):
    if session.get(DJSet, set_id) is None:
        raise HTTPException(404, "set not found")
    rows = _ordered_tracks(session, set_id)
    in_set = {tr.id for _, tr in rows}

    last_track = None
    if req.after_track_id is not None:
        last_track = session.get(Track, req.after_track_id)
    elif rows:
        last_track = rows[-1][1]

    # bridge target: the track the candidate must lead INTO (Track B)
    next_track = None
    if req.before_track_id is not None:
        next_track = session.get(Track, req.before_track_id)

    return _recommend(session, req, last_track, next_track, exclude_ids=in_set)


@router.post("/recommend")
def recommend_free(req: RecommendQuery, session: Session = Depends(get_session)):
    """Next-track / bridge suggestions for any Track A (Flow Finder), without a set."""
    if req.after_track_id is None:
        raise HTTPException(422, "after_track_id is required")
    after = session.get(Track, req.after_track_id)
    before = session.get(Track, req.before_track_id) if req.before_track_id is not None else None
    if after is None or (req.before_track_id is not None and before is None):
        raise HTTPException(404, "track not found")
    return _recommend(session, req, after, before, exclude_ids=req.exclude_ids)


@router.post("/recommend/score")
def recommend_score(req: ScoreTracksQuery, session: Session = Depends(get_session)):
    """The scores of `/recommend` for the tracks named, without its limit. Reads only."""
    after = session.get(Track, req.after_track_id)
    if after is None:
        raise HTTPException(404, "track not found")
    ctx = recommender.build_context(session, after, dj=req.profile == "dj")
    return {"after_track_id": after.id, "items": recommender.score_tracks(session, ctx, req.track_ids, reasons=req.reasons)}


def _recommend(session: Session, req: RecommendQuery, after, before, exclude_ids=()):
    ctx = recommender.build_context(
        session, after, before, exclude_ids=exclude_ids, target_bpm=req.target_bpm,
        target_energy=req.target_energy, target_role=req.target_role, max_weirdness=req.max_weirdness,
        approved_only=req.approved_only, need_bridge=req.need_bridge,
        dj=req.profile == "dj", energy_direction=req.energy_direction,
    )
    return recommender.recommend(session, ctx, limit=req.limit)


@router.post("/sets/{set_id}/log-play")
def log_set_play(set_id: int, body: PlayLog, session: Session = Depends(get_session)):
    """Log a play for every track in the set — 'after practice, log what worked'.
    Drives play_count / last_played_at so recency filters reflect real use."""
    if session.get(DJSet, set_id) is None:
        raise HTTPException(404, "set not found")
    rows = _ordered_tracks(session, set_id)
    now = datetime.now(UTC)
    for _link, tr in rows:
        session.add(PlayEvent(
            track_id=tr.id, set_id=set_id, played_at=now,
            context=body.context, crowd_reaction=body.crowd_reaction, notes=body.notes,
        ))
        tr.play_count += 1
        tr.last_played_at = now
        session.add(tr)
    session.commit()
    return {"set_id": set_id, "tracks_logged": len(rows)}


# ---- track pair notes ------------------------------------------------------

@router.get("/pair-notes")
def list_pair_notes(track_id: int | None = None, session: Session = Depends(get_session)):
    stmt = select(TrackPairNote)
    if track_id is not None:
        stmt = stmt.where(
            (TrackPairNote.from_track_id == track_id)
            | (TrackPairNote.to_track_id == track_id)
        )
    return [n.model_dump(mode="json") for n in session.exec(stmt.order_by(TrackPairNote.id.desc())).all()]


@router.post("/pair-notes")
def create_pair_note(req: PairNoteCreate, session: Session = Depends(get_session)):
    # One canonical note per ordered pair: the newest one. A repeat POST updates only the fields it
    # sent (a rating-only call keeps the text and type); older duplicates are left untouched.
    note = session.exec(
        select(TrackPairNote)
        .where(TrackPairNote.from_track_id == req.from_track_id, TrackPairNote.to_track_id == req.to_track_id)
        .order_by(TrackPairNote.id.desc())
    ).first()
    if note is None:
        note = TrackPairNote(**req.model_dump())
    else:
        for field, value in req.model_dump(exclude_unset=True).items():
            setattr(note, field, value)
    session.add(note)
    session.commit()
    session.refresh(note)
    return note.model_dump(mode="json")
